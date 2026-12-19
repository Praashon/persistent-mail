import {
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  parseRecipientAddress,
  signWebhookRequest,
} from "@persistent-mail/shared";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_BACKOFF_MS = 500;
const CONTROL_CHAR_REGEX = /[\r\n\u0000]/g;

export interface Env {
  MAIL_DOMAIN: string;
  WEBHOOK_URL: string;
  EMAIL_WEBHOOK_SECRET: string;
  MAX_RAW_EMAIL_BYTES?: string;
}

export interface ForwardableEmailMessageLike {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
}

export interface HandleEmailOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryBackoffMs?: number;
  now?: () => number;
}

function parseMaxRawBytes(raw?: string): number {
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_MAX_RAW_EMAIL_BYTES;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Invalid MAX_RAW_EMAIL_BYTES configuration.");
  }
  return parsed;
}

function normalizeEnvelopeFrom(raw: string): string {
  return raw.replace(CONTROL_CHAR_REGEX, "").trim().toLowerCase();
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function permanentRejectReason(status: number): string | null {
  if (status === 404 || status === 422) {
    return "Recipient not accepted";
  }
  if (status === 413) {
    return "Message exceeds maximum size";
  }
  return null;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      if (totalBytes + value.byteLength > maxBytes) {
        await reader.cancel("Message exceeds maximum size").catch(() => undefined);
        return null;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 1) {
    return chunks[0] ?? new Uint8Array(0);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function handleEmail(
  message: ForwardableEmailMessageLike,
  env: Env,
  options: HandleEmailOptions = {},
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryBackoffMs = options.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS;
  const now = options.now ?? (() => Date.now());

  if (!env.MAIL_DOMAIN || !env.WEBHOOK_URL || !env.EMAIL_WEBHOOK_SECRET) {
    throw new Error("Email ingress worker is missing required configuration.");
  }

  const recipient = parseRecipientAddress(message.to, env.MAIL_DOMAIN);
  if (!recipient) {
    message.setReject("Recipient not accepted");
    return;
  }

  const maxRawBytes = parseMaxRawBytes(env.MAX_RAW_EMAIL_BYTES);
  if (!Number.isFinite(message.rawSize) || message.rawSize < 0 || message.rawSize > maxRawBytes) {
    message.setReject("Message exceeds maximum size");
    return;
  }

  const bodyBytes = await readBoundedStream(message.raw, maxRawBytes);
  if (bodyBytes === null) {
    message.setReject("Message exceeds maximum size");
    return;
  }

  const envelopeFrom = normalizeEnvelopeFrom(message.from ?? "");
  const requestBody = toArrayBuffer(bodyBytes);
  const maxAttempts = 2;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const timestamp = String(Math.floor(now() / 1000));
    const nonce = globalThis.crypto.randomUUID();
    const signed = await signWebhookRequest({
      secret: env.EMAIL_WEBHOOK_SECRET,
      timestamp,
      nonce,
      envelopeFrom,
      envelopeTo: recipient.fullAddress,
      bodyBytes,
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(env.WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          ...signed.headers,
        },
        body: requestBody,
        signal: controller.signal,
      });

      await response.body?.cancel().catch(() => undefined);

      if (response.ok) {
        return;
      }

      const rejectReason = permanentRejectReason(response.status);
      if (rejectReason !== null) {
        message.setReject(rejectReason);
        return;
      }

      if (isRetryableStatus(response.status)) {
        console.warn(
          JSON.stringify({
            event: "webhook_retryable_status",
            status: response.status,
            attempt: attempt + 1,
          }),
        );
        if (attempt === 0) {
          await sleep(retryBackoffMs);
          continue;
        }
        throw new Error(`Webhook delivery failed with retryable status ${response.status}.`);
      }

      console.error(
        JSON.stringify({
          event: "webhook_non_retryable_error",
          status: response.status,
          attempt: attempt + 1,
        }),
      );
      throw new Error(`Webhook delivery failed with status ${response.status}.`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Webhook delivery failed with ")) {
        throw error;
      }

      const isTimeout = controller.signal.aborted;
      console.warn(
        JSON.stringify({
          event: isTimeout ? "webhook_timeout" : "webhook_network_error",
          attempt: attempt + 1,
        }),
      );
      if (attempt === 0) {
        await sleep(retryBackoffMs);
        continue;
      }
      throw new Error(
        isTimeout ? "Webhook delivery timed out." : "Webhook delivery failed due to network error.",
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

const worker: ExportedHandler<Env> = {
  async email(message, env) {
    await handleEmail(message, env);
  },
};

export default worker;
