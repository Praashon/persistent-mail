import { performance } from "node:perf_hooks";
import {
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  WEBHOOK_HEADERS,
  sha256Hex,
  verifyWebhookSignature,
} from "@persistent-mail/shared";
import { describe, expect, it, vi } from "vitest";
import { handleEmail, type Env, type ForwardableEmailMessageLike } from "../src/index";

const TEST_ENV: Env = {
  MAIL_DOMAIN: "mail.example.com",
  WEBHOOK_URL: "https://app.example.test/api/webhooks/email",
  EMAIL_WEBHOOK_SECRET: "test-worker-webhook-secret-value",
};

function bytesStream(bytes: Uint8Array, chunkSize = 65_536): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
}

function makeMessage(options: {
  from?: string;
  to: string;
  body: Uint8Array;
  rawSize?: number;
  chunkSize?: number;
}): { message: ForwardableEmailMessageLike; rejectMock: ReturnType<typeof vi.fn> } {
  const rejectMock = vi.fn<(reason: string) => void>();
  const message: ForwardableEmailMessageLike = {
    from: options.from ?? "sender@example.com",
    to: options.to,
    raw: bytesStream(options.body, options.chunkSize),
    rawSize: options.rawSize ?? options.body.byteLength,
    setReject: rejectMock,
  };
  return { message, rejectMock };
}

function headerValue(init: RequestInit | undefined, name: string): string {
  const headers = new Headers(init?.headers);
  return headers.get(name) ?? "";
}

describe("Cloudflare Email Ingress Worker", () => {
  it("rejects recipient outside configured MAIL_DOMAIN without calling webhook", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { message, rejectMock } = makeMessage({
      to: "user@other.example.com",
      body: new TextEncoder().encode("From: a@b.com\r\n\r\nhello"),
    });

    await handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 });

    expect(rejectMock).toHaveBeenCalledTimes(1);
    expect(rejectMock).toHaveBeenCalledWith("Recipient not accepted");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects when declared rawSize exceeds 2 MiB without calling webhook", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: new Uint8Array(16),
      rawSize: DEFAULT_MAX_RAW_EMAIL_BYTES + 1,
    });

    await handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 });

    expect(rejectMock).toHaveBeenCalledTimes(1);
    expect(rejectMock).toHaveBeenCalledWith("Message exceeds maximum size");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels stream and rejects when rawSize is spoofed small but stream exceeds 2 MiB", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const cancelSpy = vi.fn<(reason?: unknown) => Promise<void>>(async () => undefined);
    let pulls = 0;
    const oversizedChunk = new Uint8Array(DEFAULT_MAX_RAW_EMAIL_BYTES + 1);

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(oversizedChunk.subarray(0, 1_048_576));
        } else {
          controller.enqueue(oversizedChunk.subarray(1_048_576));
        }
      },
      cancel(reason) {
        return cancelSpy(reason);
      },
    });

    const rejectMock = vi.fn<(reason: string) => void>();
    const message: ForwardableEmailMessageLike = {
      from: "sender@example.com",
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      raw: stream,
      rawSize: 128, // spoofed small size
      setReject: rejectMock,
    };

    await handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 });

    expect(rejectMock).toHaveBeenCalledTimes(1);
    expect(rejectMock).toHaveBeenCalledWith("Message exceeds maximum size");
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards valid email with valid HMAC-SHA256 headers and body digest", async () => {
    const body = new TextEncoder().encode("From: a@example.com\r\nSubject: Hi\r\n\r\nHello world");
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 201 }));
    const { message, rejectMock } = makeMessage({
      from: "Sender@Example.COM",
      to: "ABCDEFGHIJKLMNOP234567ABCD@mail.example.com",
      body,
    });

    await handleEmail(message, TEST_ENV, {
      fetchImpl: fetchMock,
      retryBackoffMs: 0,
      now: () => 1_766_100_000_000,
    });

    expect(rejectMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(TEST_ENV.WEBHOOK_URL);
    expect(init?.method).toBe("POST");
    expect(headerValue(init, "content-type")).toBe("application/octet-stream");
    expect(headerValue(init, WEBHOOK_HEADERS.timestamp)).toBe("1766100000");
    expect(headerValue(init, WEBHOOK_HEADERS.envelopeFrom)).toBe("sender@example.com");
    expect(headerValue(init, WEBHOOK_HEADERS.envelopeTo)).toBe(
      "abcdefghijklmnop234567abcd@mail.example.com",
    );

    const sentBytes = new Uint8Array(init?.body as ArrayBuffer);
    expect(sentBytes.byteLength).toBe(body.byteLength);
    expect(await sha256Hex(sentBytes)).toBe(headerValue(init, WEBHOOK_HEADERS.bodySha256));

    const validSig = await verifyWebhookSignature({
      secret: TEST_ENV.EMAIL_WEBHOOK_SECRET,
      timestamp: headerValue(init, WEBHOOK_HEADERS.timestamp),
      nonce: headerValue(init, WEBHOOK_HEADERS.nonce),
      envelopeFrom: headerValue(init, WEBHOOK_HEADERS.envelopeFrom),
      envelopeTo: headerValue(init, WEBHOOK_HEADERS.envelopeTo),
      bodySha256: headerValue(init, WEBHOOK_HEADERS.bodySha256),
      signature: headerValue(init, WEBHOOK_HEADERS.signature),
    });
    expect(validSig).toBe(true);
  });

  it("accepts exact 2 MiB raw message and reports signing timing benchmark", async () => {
    const exactTwoMiB = new Uint8Array(DEFAULT_MAX_RAW_EMAIL_BYTES);
    exactTwoMiB.fill(0x61); // 'a'
    const headerPrefix = new TextEncoder().encode("From: bench@example.com\r\n\r\n");
    exactTwoMiB.set(headerPrefix, 0);

    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 201 }));
    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: exactTwoMiB,
    });

    const start = performance.now();
    await handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 });
    const elapsedMs = performance.now() - start;

    console.info(
      `[benchmark] 2 MiB Email Worker handleEmail (read + SHA-256 + HMAC-SHA-256 + mocked POST): ${elapsedMs.toFixed(2)} ms (Node V8 approximates actual Cloudflare Worker 10 ms CPU limit)`,
    );

    expect(rejectMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect((init?.body as ArrayBuffer).byteLength).toBe(DEFAULT_MAX_RAW_EMAIL_BYTES);
  });

  it("retries once on 503 with a fresh nonce and fresh timestamp and succeeds on 2nd attempt", async () => {
    let clock = 1_766_100_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => {
        clock += 2_000;
        return new Response("busy", { status: 503 });
      })
      .mockImplementationOnce(async () => new Response("{}", { status: 201 }));

    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: new TextEncoder().encode("From: a@example.com\r\n\r\nretry me"),
    });

    await handleEmail(message, TEST_ENV, {
      fetchImpl: fetchMock,
      retryBackoffMs: 0,
      now: () => clock,
    });

    expect(rejectMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstInit = fetchMock.mock.calls[0]?.[1];
    const secondInit = fetchMock.mock.calls[1]?.[1];

    expect(headerValue(firstInit, WEBHOOK_HEADERS.nonce)).not.toBe(
      headerValue(secondInit, WEBHOOK_HEADERS.nonce),
    );
    expect(headerValue(firstInit, WEBHOOK_HEADERS.timestamp)).toBe("1766100000");
    expect(headerValue(secondInit, WEBHOOK_HEADERS.timestamp)).toBe("1766100002");
  });

  it("permanently rejects on 404 and 413 without retrying", async () => {
    for (const [status, expectedReason] of [
      [404, "Recipient not accepted"],
      [413, "Message exceeds maximum size"],
      [422, "Recipient not accepted"],
    ] as const) {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response("nope", { status }));
      const { message, rejectMock } = makeMessage({
        to: "abcdefghijklmnop234567abcd@mail.example.com",
        body: new TextEncoder().encode("From: a@example.com\r\n\r\nhello"),
      });

      await handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(rejectMock).toHaveBeenCalledTimes(1);
      expect(rejectMock).toHaveBeenCalledWith(expectedReason);
    }
  });

  it("throws without calling setReject on persistent 503 after retry", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("down", { status: 503 }));
    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: new TextEncoder().encode("From: a@example.com\r\n\r\nhello"),
    });

    await expect(
      handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 }),
    ).rejects.toThrow(/503/);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rejectMock).not.toHaveBeenCalled();
  });

  it("throws without calling setReject on timeout after retry", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: new TextEncoder().encode("From: a@example.com\r\n\r\nhello"),
    });

    await expect(
      handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, timeoutMs: 20, retryBackoffMs: 0 }),
    ).rejects.toThrow(/timed out/i);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rejectMock).not.toHaveBeenCalled();
  });

  it("throws without calling setReject on 401 without retrying", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response("unauthorized", { status: 401 }),
    );
    const { message, rejectMock } = makeMessage({
      to: "abcdefghijklmnop234567abcd@mail.example.com",
      body: new TextEncoder().encode("From: a@example.com\r\n\r\nhello"),
    });

    await expect(
      handleEmail(message, TEST_ENV, { fetchImpl: fetchMock, retryBackoffMs: 0 }),
    ).rejects.toThrow(/401/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(rejectMock).not.toHaveBeenCalled();
  });
});
