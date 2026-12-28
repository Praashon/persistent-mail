import {
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  RESERVED_LOCAL_PARTS,
  WEBHOOK_HEADERS,
  isValidCustomLocalPart,
  sha256Hex,
  verifyWebhookSignature,
} from "@persistent-mail/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { handleMailtoRouterEmail } from "../../mailto-router/worker.js";

const ENV = {
  MAIL_DOMAIN: "mail.example.com",
  WEBHOOK_URL: "https://app.example.test/api/webhooks/email",
  EMAIL_WEBHOOK_SECRET: "test-router-webhook-secret-value",
  FORWARD_SUBDOMAIN: "mailto.example.com",
  PERSONAL_FORWARD_EMAIL: "personal@example.net",
};
const BODY = new TextEncoder().encode("From: a@example.com\r\nSubject: Hi\r\n\r\nHello");

function makeMessage(to: string, opts: { body?: Uint8Array; rawSize?: number } = {}) {
  const body = opts.body ?? BODY;
  return {
    from: "Sender@Example.COM",
    to,
    raw: new Response(body.slice()).body as ReadableStream<Uint8Array>,
    rawSize: opts.rawSize ?? body.byteLength,
    setReject: vi.fn<(reason: string) => void>(),
    forward: vi.fn<(destination: string) => Promise<unknown>>(async () => undefined),
  };
}

function respondWith(...statuses: number[]) {
  const queue = [...statuses];
  return vi.fn<typeof fetch>(
    async () => new Response(null, { status: queue.shift() ?? statuses.at(-1) }),
  );
}

function route(
  message: ReturnType<typeof makeMessage>,
  fetchImpl: typeof fetch,
  env: Partial<typeof ENV> & { MAX_RAW_EMAIL_BYTES?: string } = {},
) {
  return handleMailtoRouterEmail(
    message,
    { ...ENV, ...env },
    { fetchImpl, retryBackoffMs: 0, timeoutMs: 20 },
  );
}

describe("mailto-router Worker", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("forwards FORWARD_SUBDOMAIN mail first, even when the webhook is not configured", async () => {
    for (const env of [{}, { MAIL_DOMAIN: "", WEBHOOK_URL: "", EMAIL_WEBHOOK_SECRET: "" }]) {
      const fetchMock = respondWith(201);
      const message = makeMessage("Anything+tag@MAILTO.example.com");
      await route(message, fetchMock, env);
      expect(message.forward).toHaveBeenCalledExactlyOnceWith(ENV.PERSONAL_FORWARD_EMAIL);
      expect(message.setReject).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("posts custom and random names to the webhook with a signature the app accepts", async () => {
    for (const localPart of ["netflix", "GitHub.Alt", "abcdefghijklmnop234567abcd"]) {
      const fetchMock = respondWith(201);
      const message = makeMessage(`${localPart}@mail.example.com`);
      await route(message, fetchMock);

      expect(message.setReject).not.toHaveBeenCalled();
      expect(message.forward).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      const headers = new Headers(init?.headers);
      const header = (name: string) => headers.get(name) ?? "";
      expect(url).toBe(ENV.WEBHOOK_URL);
      expect(init).toMatchObject({ method: "POST", redirect: "manual" });
      expect(header("content-type")).toBe("application/octet-stream");
      expect(header(WEBHOOK_HEADERS.envelopeFrom)).toBe("sender@example.com");
      expect(header(WEBHOOK_HEADERS.envelopeTo)).toBe(
        `${localPart.toLowerCase()}@mail.example.com`,
      );
      expect(init?.body).toEqual(BODY);
      expect(header(WEBHOOK_HEADERS.bodySha256)).toBe(await sha256Hex(BODY));
      expect(
        await verifyWebhookSignature({
          secret: ENV.EMAIL_WEBHOOK_SECRET,
          timestamp: header(WEBHOOK_HEADERS.timestamp),
          nonce: header(WEBHOOK_HEADERS.nonce),
          envelopeFrom: header(WEBHOOK_HEADERS.envelopeFrom),
          envelopeTo: header(WEBHOOK_HEADERS.envelopeTo),
          bodySha256: header(WEBHOOK_HEADERS.bodySha256),
          signature: header(WEBHOOK_HEADERS.signature),
        }),
      ).toBe(true);
    }
  });

  it("applies the same name rules as packages/shared and rejects locally", async () => {
    const names = ["a", "ab", "a..b", ".ab", "ab-", "a_b", "a+b", "a b", "x@y", "", "a".repeat(65)];
    for (const name of [...RESERVED_LOCAL_PARTS, "HI", ...names]) {
      const fetchMock = respondWith(201);
      const message = makeMessage(`${name}@mail.example.com`);
      await route(message, fetchMock);
      const normalized = name.toLowerCase();
      if (isValidCustomLocalPart(normalized) && !RESERVED_LOCAL_PARTS.includes(normalized)) {
        expect(fetchMock, name).toHaveBeenCalledTimes(1);
      } else {
        expect(message.setReject, name).toHaveBeenCalledExactlyOnceWith("Address does not exist");
        expect(fetchMock, name).not.toHaveBeenCalled();
      }
    }
  });

  it("rejects unknown and lookalike domains", async () => {
    for (const to of [
      "netflix@other.example.org",
      "netflix@evilmail.example.com",
      "netflix@sub.mail.example.com",
      "netflix@mail.example.com.evil.test",
      "netflix",
    ]) {
      const fetchMock = respondWith(201);
      const message = makeMessage(to);
      await route(message, fetchMock);
      expect(message.setReject, to).toHaveBeenCalledExactlyOnceWith("Address does not exist");
      expect(fetchMock).not.toHaveBeenCalled();
    }
    // Forwarding is off unless both of its settings are present.
    const message = makeMessage("me@mailto.example.com");
    await route(message, respondWith(201), { PERSONAL_FORWARD_EMAIL: "" });
    expect(message.forward).not.toHaveBeenCalled();
    expect(message.setReject).toHaveBeenCalledExactlyOnceWith("Address does not exist");
  });

  it("maps permanent webhook answers to SMTP rejections without retrying", async () => {
    for (const [status, reason] of [
      [404, "Recipient not accepted"],
      [422, "Recipient not accepted"],
      [413, "Message exceeds maximum size"],
    ] as const) {
      const fetchMock = respondWith(status);
      const message = makeMessage("netflix@mail.example.com");
      await route(message, fetchMock);
      expect(message.setReject).toHaveBeenCalledExactlyOnceWith(reason);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("enforces the size limit on both the declared size and the real stream", async () => {
    const tooBig = new Uint8Array(DEFAULT_MAX_RAW_EMAIL_BYTES + 1);
    const cases = [
      { message: makeMessage("ab@mail.example.com", { rawSize: tooBig.byteLength }), env: {} },
      { message: makeMessage("ab@mail.example.com", { body: tooBig, rawSize: 10 }), env: {} },
      { message: makeMessage("ab@mail.example.com"), env: { MAX_RAW_EMAIL_BYTES: "5" } },
    ];
    for (const { message, env } of cases) {
      const fetchMock = respondWith(201);
      await route(message, fetchMock, env);
      expect(message.setReject).toHaveBeenCalledExactlyOnceWith("Message exceeds maximum size");
      expect(fetchMock).not.toHaveBeenCalled();
    }

    const fetchMock = respondWith(201);
    const exact = makeMessage("ab@mail.example.com", { body: tooBig.subarray(1) });
    await route(exact, fetchMock);
    expect(exact.setReject).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 503 once with a fresh nonce, then throws so the sender retries", async () => {
    const recovered = respondWith(503, 201);
    await route(makeMessage("netflix@mail.example.com"), recovered);
    const nonces = recovered.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get(WEBHOOK_HEADERS.nonce),
    );
    expect(new Set(nonces).size).toBe(2);

    const failing = respondWith(503);
    const message = makeMessage("netflix@mail.example.com");
    await expect(route(message, failing)).rejects.toThrow("Webhook delivery failed");
    expect(failing).toHaveBeenCalledTimes(2);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it("retries network errors and timeouts, then throws", async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError("network down");
    });
    const hanging = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    for (const fetchMock of [offline, hanging]) {
      const message = makeMessage("netflix@mail.example.com");
      await expect(route(message, fetchMock)).rejects.toThrow("Webhook delivery failed");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(message.setReject).not.toHaveBeenCalled();
    }
  });

  it("defers mail instead of bouncing it on a bad secret, a redirect, or missing settings", async () => {
    for (const status of [401, 302]) {
      const fetchMock = respondWith(status);
      const message = makeMessage("netflix@mail.example.com");
      await expect(route(message, fetchMock)).rejects.toThrow("Webhook delivery failed");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(message.setReject).not.toHaveBeenCalled();
    }
    for (const env of [
      { MAIL_DOMAIN: "" },
      { WEBHOOK_URL: "" },
      { EMAIL_WEBHOOK_SECRET: "" },
      { MAX_RAW_EMAIL_BYTES: "lots" },
    ]) {
      const message = makeMessage("netflix@mail.example.com");
      await expect(route(message, respondWith(201), env)).rejects.toThrow(/configuration/);
      expect(message.setReject).not.toHaveBeenCalled();
    }
  });

  it("wires the default email export to the router without logging addresses", async () => {
    const fetchMock = respondWith(401);
    vi.stubGlobal("fetch", fetchMock);
    await expect(worker.email(makeMessage("netflix@mail.example.com"), ENV)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).toContain("webhook_error_status");
    expect(logged).not.toMatch(/netflix|sender@|router-webhook-secret/);
  });
});
