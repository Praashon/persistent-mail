import crypto from "node:crypto";
import {
  WEBHOOK_HEADERS,
  WEBHOOK_REPLAY_WINDOW_SECONDS,
  parseRecipientAddress,
  constantTimeEqualHex,
  sha256Hex,
  verifyWebhookSignature,
} from "@persistent-mail/shared";
import type { DbClient } from "@/lib/db/client";
import { assertMessageWritesAllowed } from "@/lib/db/quota";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { extractCandidates } from "@/lib/mail/extract-candidates";
import { parseInboundMime } from "@/lib/mail/parse-mime";
import { sanitizeAndBoundBodies } from "@/lib/mail/sanitize";

const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;
const TIMESTAMP_REGEX = /^\d{1,20}$/;
const NONCE_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
const HEADER_CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const MAX_ENVELOPE_ADDRESS_LENGTH = 320;

export type InboundWebhookResult = {
  messageId: string;
  inboxId: string;
  evictedCount: number;
  bodyTruncated: boolean;
};

type ValidatedWebhookHeaders = {
  timestamp: string;
  timestampSeconds: number;
  nonce: string;
  envelopeFrom: string;
  envelopeTo: string;
  bodySha256: string;
  signature: string;
};

function validateWebhookHeaders(headers: Headers): ValidatedWebhookHeaders {
  const timestamp = headers.get(WEBHOOK_HEADERS.timestamp)?.trim() ?? "";
  const nonce = headers.get(WEBHOOK_HEADERS.nonce)?.trim() ?? "";
  const rawEnvelopeFrom = headers.get(WEBHOOK_HEADERS.envelopeFrom);
  const envelopeTo = headers.get(WEBHOOK_HEADERS.envelopeTo)?.trim() ?? "";
  const bodySha256 = headers.get(WEBHOOK_HEADERS.bodySha256)?.trim() ?? "";
  const signature = headers.get(WEBHOOK_HEADERS.signature)?.trim() ?? "";

  if (
    rawEnvelopeFrom === null ||
    timestamp.length === 0 ||
    nonce.length === 0 ||
    envelopeTo.length === 0 ||
    bodySha256.length === 0 ||
    signature.length === 0
  ) {
    throw new AppError(400, "MISSING_WEBHOOK_HEADERS", "Required webhook headers are missing.");
  }

  const envelopeFrom = rawEnvelopeFrom.trim().toLowerCase();

  if (
    HEADER_CONTROL_CHAR_REGEX.test(timestamp) ||
    HEADER_CONTROL_CHAR_REGEX.test(nonce) ||
    HEADER_CONTROL_CHAR_REGEX.test(envelopeFrom) ||
    HEADER_CONTROL_CHAR_REGEX.test(envelopeTo) ||
    HEADER_CONTROL_CHAR_REGEX.test(bodySha256) ||
    HEADER_CONTROL_CHAR_REGEX.test(signature)
  ) {
    throw new AppError(
      400,
      "INVALID_WEBHOOK_HEADERS",
      "Webhook headers contain invalid characters.",
    );
  }

  if (!TIMESTAMP_REGEX.test(timestamp)) {
    throw new AppError(400, "INVALID_WEBHOOK_HEADERS", "Invalid webhook timestamp header.");
  }

  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || timestampSeconds <= 0) {
    throw new AppError(400, "INVALID_WEBHOOK_HEADERS", "Invalid webhook timestamp header.");
  }

  if (!NONCE_REGEX.test(nonce)) {
    throw new AppError(400, "INVALID_WEBHOOK_HEADERS", "Invalid webhook nonce header.");
  }

  if (
    envelopeFrom.length > MAX_ENVELOPE_ADDRESS_LENGTH ||
    envelopeTo.length > MAX_ENVELOPE_ADDRESS_LENGTH
  ) {
    throw new AppError(400, "INVALID_WEBHOOK_HEADERS", "Envelope header exceeds maximum length.");
  }

  if (!HEX_SHA256_REGEX.test(bodySha256) || !HEX_SHA256_REGEX.test(signature)) {
    throw new AppError(
      400,
      "INVALID_WEBHOOK_HEADERS",
      "Invalid webhook digest or signature format.",
    );
  }

  return {
    timestamp,
    timestampSeconds,
    nonce,
    envelopeFrom,
    envelopeTo: envelopeTo.toLowerCase(),
    bodySha256: bodySha256.toLowerCase(),
    signature: signature.toLowerCase(),
  };
}

async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null && contentLengthHeader.trim().length > 0) {
    const declaredLength = Number(contentLengthHeader.trim());
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await request.body?.cancel().catch(() => undefined);
      throw new AppError(413, "PAYLOAD_TOO_LARGE", "Message exceeds maximum allowed size.");
    }
  }

  if (!request.body) {
    throw new AppError(400, "EMPTY_BODY", "Webhook request body is empty.");
  }

  const reader = request.body.getReader();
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
        await reader.cancel("Payload exceeds maximum allowed size").catch(() => undefined);
        throw new AppError(413, "PAYLOAD_TOO_LARGE", "Message exceeds maximum allowed size.");
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new AppError(400, "EMPTY_BODY", "Webhook request body is empty.");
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

function asDatabaseError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  return new AppError(
    503,
    "DATABASE_UNAVAILABLE",
    "Temporary database error while processing inbound email.",
    true,
  );
}

export type InboundEmailEnv = Pick<
  AppEnv,
  | "MAIL_DOMAIN"
  | "EMAIL_WEBHOOK_SECRET"
  | "MAX_RAW_EMAIL_BYTES"
  | "MAX_STORED_BODY_BYTES"
  | "MAX_MESSAGES_PER_INBOX"
  | "DB_QUOTA_BYTES"
  | "QUOTA_PROVISIONING_STOP_PCT"
  | "QUOTA_WRITE_PAUSE_PCT"
>;

/**
 * Verifies, parses, sanitizes, and atomically stores an inbound email webhook.
 *
 * Delivery semantics (at-least-once):
 * - Uncommitted messages are never acknowledged (any database or quota failure
 *   returns retryable HTTP 503 so the Email Worker/sender can retry).
 * - Because inbound SMTP has no universal idempotency key, a post-commit
 *   redelivery bearing a fresh nonce and timestamp can insert a duplicate row.
 * - Replaying the exact same nonce within the replay window is rejected (409).
 */
export async function processInboundEmailWebhook(
  request: Request,
  deps: { db: DbClient; env: InboundEmailEnv; now?: () => Date },
): Promise<InboundWebhookResult> {
  const { db, env } = deps;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowSeconds = Math.floor(nowDate.getTime() / 1000);
  const nowIso = nowDate.toISOString();

  const headers = validateWebhookHeaders(request.headers);

  if (Math.abs(nowSeconds - headers.timestampSeconds) > WEBHOOK_REPLAY_WINDOW_SECONDS) {
    throw new AppError(401, "INVALID_TIMESTAMP", "Webhook timestamp is outside replay window.");
  }

  const rawBytes = await readBoundedBody(request, env.MAX_RAW_EMAIL_BYTES);

  const actualBodySha256 = await sha256Hex(rawBytes);
  if (!constantTimeEqualHex(actualBodySha256, headers.bodySha256)) {
    throw new AppError(401, "INVALID_SIGNATURE", "Webhook body digest mismatch.");
  }

  const validSignature = await verifyWebhookSignature({
    secret: env.EMAIL_WEBHOOK_SECRET,
    timestamp: headers.timestamp,
    nonce: headers.nonce,
    envelopeFrom: headers.envelopeFrom,
    envelopeTo: headers.envelopeTo,
    bodySha256: actualBodySha256,
    signature: headers.signature,
  });
  if (!validSignature) {
    throw new AppError(401, "INVALID_SIGNATURE", "Webhook signature verification failed.");
  }

  const recipient = parseRecipientAddress(headers.envelopeTo, env.MAIL_DOMAIN);
  if (!recipient) {
    throw new AppError(422, "INVALID_RECIPIENT", "Recipient address is not accepted.");
  }

  try {
    // Opportunistically prune expired replay-window nonces.
    await db.query("DELETE FROM webhook_nonces WHERE expires_at < $1", [nowIso]);

    // Pause message writes at the configured quota threshold (default 90%).
    try {
      await assertMessageWritesAllowed(db, env);
    } catch (error) {
      if (error instanceof AppError && error.code === "QUOTA_WRITES_PAUSED") {
        console.warn(
          JSON.stringify({
            event: "inbound_email_paused",
            code: "QUOTA_WRITES_PAUSED",
          }),
        );
      }
      throw error;
    }

    // Pre-check nonce replay and active recipient BEFORE spending CPU on MIME parsing.
    const existingNonce = await db.query<{ nonce: string }>(
      "SELECT nonce FROM webhook_nonces WHERE nonce = $1 AND expires_at >= $2",
      [headers.nonce, nowIso],
    );
    if (existingNonce.rows.length > 0) {
      throw new AppError(409, "NONCE_REPLAYED", "Webhook nonce has already been used.");
    }

    const precheckInbox = await db.query<{ id: string; status: string }>(
      "SELECT id, status FROM inboxes WHERE local_part = $1",
      [recipient.localPart],
    );
    const precheckRow = precheckInbox.rows[0];
    if (!precheckRow || precheckRow.status !== "active") {
      throw new AppError(404, "RECIPIENT_NOT_FOUND", "Recipient inbox does not exist.");
    }
  } catch (error) {
    throw asDatabaseError(error);
  }

  // Parse MIME, extract OTP/link candidates BEFORE body truncation, then sanitize and bound.
  const parsed = await parseInboundMime(rawBytes, {
    envelopeFrom: headers.envelopeFrom,
  });
  const candidates = extractCandidates({
    textBody: parsed.textBody,
    rawHtml: parsed.rawHtml,
  });
  const sanitized = sanitizeAndBoundBodies({
    textBody: parsed.textBody,
    rawHtml: parsed.rawHtml,
    maxStoredBodyBytes: env.MAX_STORED_BODY_BYTES,
  });

  const messageId = crypto.randomUUID();
  const requestTimestampIso = new Date(headers.timestampSeconds * 1000).toISOString();
  const nonceExpiresAtIso = new Date(
    (headers.timestampSeconds + WEBHOOK_REPLAY_WINDOW_SECONDS) * 1000,
  ).toISOString();

  try {
    return await db.withTransaction(async (tx) => {
      // 1. Atomically claim the nonce inside the transaction.
      const nonceInsert = await tx.query<{ nonce: string }>(
        `INSERT INTO webhook_nonces (nonce, request_timestamp, expires_at, consumed_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (nonce) DO NOTHING
         RETURNING nonce`,
        [headers.nonce, requestTimestampIso, nonceExpiresAtIso, nowIso],
      );
      if (nonceInsert.rows.length === 0) {
        throw new AppError(409, "NONCE_REPLAYED", "Webhook nonce has already been used.");
      }

      // 2. Lock the recipient inbox row to serialize FIFO eviction and deletion checks.
      const inboxResult = await tx.query<{ id: string; status: string }>(
        "SELECT id, status FROM inboxes WHERE local_part = $1 FOR UPDATE",
        [recipient.localPart],
      );
      const inbox = inboxResult.rows[0];
      if (!inbox || inbox.status !== "active") {
        throw new AppError(404, "RECIPIENT_NOT_FOUND", "Recipient inbox does not exist.");
      }

      // 3. Insert parsed and sanitized message (metadata-only attachments).
      await tx.query(
        `INSERT INTO messages (
           id,
           inbox_id,
           received_at,
           envelope_from,
           sender,
           subject,
           headers_json,
           auth_summary_json,
           text_body,
           sanitized_html,
           body_truncated,
           attachments_json,
           extracted_candidates_json,
           raw_size_bytes
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7::jsonb, $8::jsonb, $9, $10, $11,
           $12::jsonb, $13::jsonb, $14
         )`,
        [
          messageId,
          inbox.id,
          nowIso,
          headers.envelopeFrom || null,
          parsed.sender || null,
          parsed.subject || null,
          JSON.stringify(parsed.headers),
          JSON.stringify(parsed.authSummary),
          sanitized.textBody,
          sanitized.sanitizedHtml,
          sanitized.bodyTruncated,
          JSON.stringify(parsed.attachments),
          JSON.stringify(candidates),
          rawBytes.byteLength,
        ],
      );

      // 4. Retain strictly the newest MAX_MESSAGES_PER_INBOX ordered (received_at DESC, id DESC).
      const evicted = await tx.query<{ id: string }>(
        `DELETE FROM messages
         WHERE inbox_id = $1
           AND id NOT IN (
             SELECT id FROM messages
             WHERE inbox_id = $1
             ORDER BY received_at DESC, id DESC
             LIMIT $2
           )
         RETURNING id`,
        [inbox.id, env.MAX_MESSAGES_PER_INBOX],
      );

      return {
        messageId,
        inboxId: inbox.id,
        evictedCount: evicted.rows.length,
        bodyTruncated: sanitized.bodyTruncated,
      };
    });
  } catch (error) {
    throw asDatabaseError(error);
  }
}
