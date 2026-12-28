/**
 * mailto-router: catch-all Cloudflare Email Worker for the production domain.
 *
 * Self-contained on purpose: no imports, so it can be pasted into the Cloudflare dashboard editor.
 * The name rules and signing format mirror packages/shared; tests in
 * workers/email-ingress/tests/mailto-router.test.ts fail if the two drift apart.
 *
 * Settings (Worker variables and secrets, never written in this file):
 *   MAIL_DOMAIN             required  e.g. mail.example.com
 *   WEBHOOK_URL             required  final URL of /api/webhooks/email (redirects are not followed)
 *   EMAIL_WEBHOOK_SECRET    required  secret, same value as the web app
 *   FORWARD_SUBDOMAIN       optional  e.g. mailto.example.com
 *   PERSONAL_FORWARD_EMAIL  optional  verified destination for FORWARD_SUBDOMAIN; set both or neither
 *   MAX_RAW_EMAIL_BYTES     optional  default 2097152
 */

const DEFAULT_MAX_RAW_EMAIL_BYTES = 2_097_152;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_BACKOFF_MS = 500;
const MAX_ATTEMPTS = 2;

const LOCAL_PART_REGEX = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const RESERVED_LOCAL_PARTS = new Set(["hi", "postmaster", "abuse", "mailer-daemon"]);

const REJECT_UNKNOWN_ADDRESS = "Address does not exist";
const REJECT_RECIPIENT = "Recipient not accepted";
const REJECT_TOO_LARGE = "Message exceeds maximum size";

const textEncoder = new TextEncoder();

function normalize(value) {
  return (value ?? "").trim().toLowerCase();
}

function isAcceptedLocalPart(localPart) {
  return (
    localPart.length >= 2 &&
    localPart.length <= 64 &&
    !localPart.includes("..") &&
    LOCAL_PART_REGEX.test(localPart) &&
    !RESERVED_LOCAL_PARTS.has(localPart)
  );
}

function parseMaxRawBytes(raw) {
  const value = String(raw ?? "").trim();
  if (value === "") {
    return DEFAULT_MAX_RAW_EMAIL_BYTES;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Invalid MAX_RAW_EMAIL_BYTES configuration.");
  }
  return parsed;
}

/** Returns null when the stream is larger than maxBytes, whatever size the message declared. */
async function readBoundedStream(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel(REJECT_TOO_LARGE).catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function deliverToWebhook(message, env, recipient, options) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryBackoffMs = options.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS;
  const now = options.now ?? Date.now;

  const maxRawBytes = parseMaxRawBytes(env.MAX_RAW_EMAIL_BYTES);
  if (!(message.rawSize >= 0 && message.rawSize <= maxRawBytes)) {
    message.setReject(REJECT_TOO_LARGE);
    return;
  }
  const body = await readBoundedStream(message.raw, maxRawBytes);
  if (body === null) {
    message.setReject(REJECT_TOO_LARGE);
    return;
  }

  // Hashed and imported once, not per attempt, to stay inside the 10 ms CPU limit.
  const bodySha256 = toHex(await crypto.subtle.digest("SHA-256", body));
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(env.EMAIL_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const envelopeFrom = normalize((message.from ?? "").replace(/[\r\n\u0000]/g, ""));

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      await sleep(retryBackoffMs);
    }

    // The webhook rejects a reused nonce, so every attempt is signed afresh.
    const timestamp = String(Math.floor(now() / 1000));
    const nonce = crypto.randomUUID();
    const canonical = `v1\n${timestamp}\n${nonce}\n${envelopeFrom}\n${recipient}\n${bodySha256}`;
    const signature = toHex(await crypto.subtle.sign("HMAC", key, textEncoder.encode(canonical)));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(env.WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "x-pm-timestamp": timestamp,
          "x-pm-nonce": nonce,
          "x-pm-envelope-from": envelopeFrom,
          "x-pm-envelope-to": recipient,
          "x-pm-body-sha256": bodySha256,
          "x-pm-signature": signature,
        },
        body,
        // A redirect to a login page that answers 200 would look like a delivered message.
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      const event = controller.signal.aborted ? "webhook_timeout" : "webhook_network_error";
      console.warn(JSON.stringify({ event, attempt }));
      continue;
    } finally {
      clearTimeout(timeoutId);
    }

    await response.body?.cancel().catch(() => undefined);
    if (response.ok) {
      return;
    }
    if (response.status === 404 || response.status === 422) {
      message.setReject(REJECT_RECIPIENT);
      return;
    }
    if (response.status === 413) {
      message.setReject(REJECT_TOO_LARGE);
      return;
    }
    console.warn(
      JSON.stringify({ event: "webhook_error_status", status: response.status, attempt }),
    );
    if (!isRetryableStatus(response.status)) {
      break;
    }
  }

  // Throwing makes Cloudflare answer with a temporary SMTP error, so the sender tries again later.
  throw new Error("Webhook delivery failed.");
}

/**
 * @param {{
 *   from: string;
 *   to: string;
 *   raw: ReadableStream<Uint8Array>;
 *   rawSize: number;
 *   setReject(reason: string): void;
 *   forward(destination: string): Promise<unknown>;
 * }} message
 * @param {{
 *   MAIL_DOMAIN: string;
 *   WEBHOOK_URL: string;
 *   EMAIL_WEBHOOK_SECRET: string;
 *   FORWARD_SUBDOMAIN?: string;
 *   PERSONAL_FORWARD_EMAIL?: string;
 *   MAX_RAW_EMAIL_BYTES?: string;
 * }} env
 * @param {{
 *   fetchImpl?: typeof fetch;
 *   timeoutMs?: number;
 *   retryBackoffMs?: number;
 *   now?: () => number;
 * }} [options]
 * @returns {Promise<void>}
 */
export async function handleMailtoRouterEmail(message, env, options = {}) {
  const recipient = normalize(message.to);

  // 1. Existing personal forward. Runs before the config check so it never depends on the webhook.
  const forwardDomain = normalize(env.FORWARD_SUBDOMAIN);
  if (forwardDomain && env.PERSONAL_FORWARD_EMAIL && recipient.endsWith(`@${forwardDomain}`)) {
    await message.forward(env.PERSONAL_FORWARD_EMAIL);
    return;
  }

  // Throwing on missing settings defers mail instead of bouncing it.
  const mailDomain = normalize(env.MAIL_DOMAIN);
  if (!mailDomain || !env.WEBHOOK_URL || !env.EMAIL_WEBHOOK_SECRET) {
    throw new Error("mailto-router is missing required configuration.");
  }

  // 2. Persistent Mail. The webhook answers 404 for names that are not active inboxes.
  const mailSuffix = `@${mailDomain}`;
  if (
    recipient.endsWith(mailSuffix) &&
    isAcceptedLocalPart(recipient.slice(0, -mailSuffix.length))
  ) {
    await deliverToWebhook(message, env, recipient, options);
    return;
  }

  // 3. Reserved or invalid names, and every other domain.
  message.setReject(REJECT_UNKNOWN_ADDRESS);
}

const worker = {
  async email(message, env) {
    await handleMailtoRouterEmail(message, env);
  },
};

export default worker;
