import { randomBytes, randomUUID } from "node:crypto";
import {
  EVICTION_WARNING_THRESHOLD,
  LOCAL_PART_ENTROPY_BYTES,
  encodeBase32128Bit,
  isReservedLocalPart,
  isValidCustomLocalPart,
  isValidGeneratedLocalPart,
} from "@persistent-mail/shared";
import { z } from "zod";
import type { DbClient, DbQueryable } from "@/lib/db/client";
import { assertProvisioningAllowed } from "@/lib/db/quota";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { recordAuditEvent } from "@/lib/security/audit";
import { RATE_LIMIT_PRESETS, consumeRateLimit } from "@/lib/security/rate-limit";

const MAX_LOCAL_PART_ATTEMPTS = 5;
const DEFAULT_MESSAGES_PAGE_LIMIT = 25;
const MAX_MESSAGES_PAGE_LIMIT = 100;
const MAX_CURSOR_LENGTH = 256;

const uuidSchema = z.string().uuid();
const base64UrlSchema = z
  .string()
  .min(1)
  .max(MAX_CURSOR_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/);
const isoTimestampCursorSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/)
  .refine((value) => Number.isFinite(Date.parse(value)), {
    message: "Invalid timestamp",
  });

const cursorPayloadSchema = z
  .object({
    receivedAt: isoTimestampCursorSchema,
    id: uuidSchema,
  })
  .strict();

export type InboxEnv = Pick<
  AppEnv,
  | "MAIL_DOMAIN"
  | "MAX_INBOXES_PER_ACCOUNT"
  | "MAX_ACTIVE_INBOXES_GLOBAL"
  | "MAX_MESSAGES_PER_INBOX"
  | "DB_QUOTA_BYTES"
  | "QUOTA_PROVISIONING_STOP_PCT"
  | "QUOTA_WRITE_PAUSE_PCT"
>;

export interface InboxSummary {
  id: string;
  userId: string;
  ownerEmail?: string;
  localPart: string;
  address: string;
  status: "active" | "deleted";
  createdAt: string;
  deletedAt: string | null;
  messageCount: number;
  maxMessages: number;
  evictionWarning: boolean;
}

export interface AuthSummary {
  available: boolean;
  informationalOnly: boolean;
  reason?: string;
  authservId?: string;
  spf?: string | null;
  dkim?: string | null;
  dmarc?: string | null;
}

export interface AttachmentMetadata {
  filename: string | null;
  contentType: string;
  sizeBytes: number;
  contentDisposition: string | null;
}

export interface OtpCandidate {
  value: string;
  confidence: "high" | "medium";
  contextLabel: string;
  heuristic: true;
}

export interface LinkCandidate {
  url: string;
  label?: string;
  heuristic: true;
}

export interface ExtractedCandidates {
  otps: OtpCandidate[];
  links: LinkCandidate[];
}

export interface MessageHeader {
  name: string;
  value: string;
}

export interface MessageSummary {
  id: string;
  inboxId: string;
  receivedAt: string;
  envelopeFrom: string | null;
  sender: string | null;
  subject: string | null;
  bodyTruncated: boolean;
  rawSizeBytes: number;
  attachmentCount: number;
  hasHtml: boolean;
  otpCount: number;
  linkCount: number;
  authSummary: AuthSummary;
}

export interface MessageDetail {
  id: string;
  inboxId: string;
  receivedAt: string;
  envelopeFrom: string | null;
  sender: string | null;
  subject: string | null;
  headers: MessageHeader[];
  authSummary: AuthSummary;
  textBody: string;
  sanitizedHtml: string;
  bodyTruncated: boolean;
  attachments: AttachmentMetadata[];
  extractedCandidates: ExtractedCandidates;
  rawSizeBytes: number;
}

export interface PaginatedMessages {
  inbox: InboxSummary;
  messages: MessageSummary[];
  nextCursor: string | null;
  messageCount: number;
  maxMessages: number;
  evictionWarning: boolean;
}

export interface DeleteMessageResult {
  deleted: true;
  id: string;
  inboxId: string;
}

export interface ClearInboxMessagesResult {
  cleared: true;
  inboxId: string;
  deletedMessageCount: number;
}

export interface DeleteInboxResult {
  deleted: true;
  id: string;
  address: string;
  deletedAt: string;
  deletedMessageCount: number;
  addressReserved: true;
}

interface InboxRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  owner_email?: string;
  local_part: string;
  status: string;
  created_at: Date | string;
  deleted_at: Date | string | null;
  message_count?: number | string;
}

interface MessageSummaryRow extends Record<string, unknown> {
  id: string;
  inbox_id: string;
  received_at: Date | string;
  received_at_cursor: string;
  envelope_from: string | null;
  sender: string | null;
  subject: string | null;
  body_truncated: boolean;
  raw_size_bytes: number | string;
  auth_summary_json: unknown;
  has_html: boolean;
  attachment_count: number | string;
  otp_count: number | string;
  link_count: number | string;
}

interface MessageDetailRow extends Record<string, unknown> {
  id: string;
  inbox_id: string;
  received_at: Date | string;
  envelope_from: string | null;
  sender: string | null;
  subject: string | null;
  headers_json: unknown;
  auth_summary_json: unknown;
  text_body: string;
  sanitized_html: string;
  body_truncated: boolean;
  attachments_json: unknown;
  extracted_candidates_json: unknown;
  raw_size_bytes: number | string;
}

function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const record = error as { code?: unknown; cause?: unknown };
  if (record.code === "23505") {
    return true;
  }
  if (record.cause && typeof record.cause === "object") {
    return (record.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

export function assertValidUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} identifier.`);
  }
  return parsed.data;
}

export function computeEvictionWarning(messageCount: number, maxMessages: number): boolean {
  const threshold = maxMessages === 100 ? EVICTION_WARNING_THRESHOLD : Math.ceil(maxMessages * 0.9);
  return messageCount >= threshold;
}

export function generateRandomLocalPart(): string {
  return encodeBase32128Bit(randomBytes(LOCAL_PART_ENTROPY_BYTES));
}

function toInboxSummary(row: InboxRow, messageCount: number, env: InboxEnv): InboxSummary {
  const maxMessages = env.MAX_MESSAGES_PER_INBOX;
  const status = row.status === "deleted" ? "deleted" : "active";
  const summary: InboxSummary = {
    id: row.id,
    userId: row.user_id,
    localPart: row.local_part,
    address: `${row.local_part}@${env.MAIL_DOMAIN}`,
    status,
    createdAt: toIsoString(row.created_at),
    deletedAt: row.deleted_at ? toIsoString(row.deleted_at) : null,
    messageCount,
    maxMessages,
    evictionWarning: computeEvictionWarning(messageCount, maxMessages),
  };
  if (typeof row.owner_email === "string") {
    summary.ownerEmail = row.owner_email;
  }
  return summary;
}

function extractAuthMethodResult(value: unknown): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (isRecord(value) && typeof value.result === "string") {
    return value.result;
  }
  return null;
}

export function normalizeAuthSummary(raw: unknown): AuthSummary {
  if (!isRecord(raw)) {
    return {
      available: false,
      informationalOnly: true,
    };
  }
  const summary: AuthSummary = {
    available: raw.available === true,
    informationalOnly: true,
  };
  if (typeof raw.reason === "string") {
    summary.reason = raw.reason;
  }
  if (typeof raw.authservId === "string") {
    summary.authservId = raw.authservId;
  }
  const spf = extractAuthMethodResult(raw.spf);
  if (spf !== undefined) {
    summary.spf = spf;
  }
  const dkim = extractAuthMethodResult(raw.dkim);
  if (dkim !== undefined) {
    summary.dkim = dkim;
  }
  const dmarc = extractAuthMethodResult(raw.dmarc);
  if (dmarc !== undefined) {
    summary.dmarc = dmarc;
  }
  return summary;
}

export function normalizeAttachmentMetadata(raw: unknown): AttachmentMetadata[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: AttachmentMetadata[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const rawFilename = entry.filename;
    const filename = typeof rawFilename === "string" && rawFilename.length > 0 ? rawFilename : null;
    const rawContentType = entry.contentType ?? entry.mimeType;
    const contentType =
      typeof rawContentType === "string" && rawContentType.length > 0
        ? rawContentType
        : "application/octet-stream";
    const rawSize = entry.sizeBytes ?? entry.size;
    const numericSize = typeof rawSize === "number" ? rawSize : Number(rawSize);
    const sizeBytes =
      Number.isFinite(numericSize) && numericSize >= 0 ? Math.floor(numericSize) : 0;
    const rawDisposition = entry.contentDisposition ?? entry.disposition;
    const contentDisposition =
      typeof rawDisposition === "string" && rawDisposition.length > 0 ? rawDisposition : null;

    items.push({
      filename,
      contentType,
      sizeBytes,
      contentDisposition,
    });
  }
  return items;
}

export function normalizeExtractedCandidates(raw: unknown): ExtractedCandidates {
  if (!isRecord(raw)) {
    return { otps: [], links: [] };
  }

  const otps: OtpCandidate[] = [];
  if (Array.isArray(raw.otps)) {
    for (const entry of raw.otps) {
      if (!isRecord(entry) || typeof entry.value !== "string" || entry.value.length === 0) {
        continue;
      }
      const confidence = entry.confidence === "high" ? "high" : "medium";
      const contextLabel =
        typeof entry.contextLabel === "string" ? entry.contextLabel : "verification candidate";
      otps.push({
        value: entry.value,
        confidence,
        contextLabel,
        heuristic: true,
      });
    }
  }

  const links: LinkCandidate[] = [];
  if (Array.isArray(raw.links)) {
    for (const entry of raw.links) {
      if (!isRecord(entry) || typeof entry.url !== "string") {
        continue;
      }
      if (!entry.url.toLowerCase().startsWith("https://")) {
        continue;
      }
      const candidate: LinkCandidate = {
        url: entry.url,
        heuristic: true,
      };
      if (typeof entry.label === "string" && entry.label.length > 0) {
        candidate.label = entry.label;
      }
      links.push(candidate);
    }
  }

  return { otps, links };
}

export function normalizeHeaders(raw: unknown): MessageHeader[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const headers: MessageHeader[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    if (typeof entry.name === "string" && typeof entry.value === "string") {
      headers.push({ name: entry.name, value: entry.value });
    }
  }
  return headers;
}

export function mapMessageDetailRow(row: MessageDetailRow): MessageDetail {
  return {
    id: row.id,
    inboxId: row.inbox_id,
    receivedAt: toIsoString(row.received_at),
    envelopeFrom: row.envelope_from ?? null,
    sender: row.sender ?? null,
    subject: row.subject ?? null,
    headers: normalizeHeaders(row.headers_json),
    authSummary: normalizeAuthSummary(row.auth_summary_json),
    textBody: typeof row.text_body === "string" ? row.text_body : "",
    sanitizedHtml: typeof row.sanitized_html === "string" ? row.sanitized_html : "",
    bodyTruncated: Boolean(row.body_truncated),
    attachments: normalizeAttachmentMetadata(row.attachments_json),
    extractedCandidates: normalizeExtractedCandidates(row.extracted_candidates_json),
    rawSizeBytes: Number(row.raw_size_bytes),
  };
}

function encodeCursor(payload: { receivedAt: string; id: string }): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(raw: string): { receivedAt: string; id: string } {
  const safeToken = base64UrlSchema.safeParse(raw);
  if (!safeToken.success) {
    throw new AppError(400, "INVALID_CURSOR", "Invalid pagination cursor.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(Buffer.from(safeToken.data, "base64url").toString("utf8"));
  } catch {
    throw new AppError(400, "INVALID_CURSOR", "Invalid pagination cursor.");
  }

  const parsed = cursorPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_CURSOR", "Invalid pagination cursor.");
  }
  return parsed.data;
}

export async function loadAccessibleInbox(
  tx: DbQueryable,
  env: InboxEnv,
  opts: {
    inboxId: string;
    actorUserId: string;
    asOwner: boolean;
    includeMessageCount?: boolean;
  },
): Promise<InboxSummary> {
  const result = opts.includeMessageCount
    ? await tx.query<InboxRow>(
        `
          SELECT
            i.id,
            i.user_id,
            u.email AS owner_email,
            i.local_part,
            i.status,
            i.created_at,
            i.deleted_at,
            COUNT(m.id)::int AS message_count
          FROM inboxes i
          JOIN users u ON u.id = i.user_id
          LEFT JOIN messages m ON m.inbox_id = i.id
          WHERE i.id = $1
          GROUP BY i.id, u.email
        `,
        [opts.inboxId],
      )
    : await tx.query<InboxRow>(
        `
          SELECT
            i.id,
            i.user_id,
            u.email AS owner_email,
            i.local_part,
            i.status,
            i.created_at,
            i.deleted_at
          FROM inboxes i
          JOIN users u ON u.id = i.user_id
          WHERE i.id = $1
        `,
        [opts.inboxId],
      );

  const row = result.rows[0];
  if (!row) {
    throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
  }

  if (!opts.asOwner && (row.user_id !== opts.actorUserId || row.status !== "active")) {
    throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
  }

  return toInboxSummary(row, Number(row.message_count ?? 0), env);
}

export async function createInbox(
  db: DbClient,
  env: InboxEnv,
  userId: string,
  opts?: {
    localPart?: string;
    generateLocalPart?: () => string;
    now?: Date;
  },
): Promise<InboxSummary> {
  const validUserId = assertValidUuid(userId, "user");
  const now = opts?.now ?? new Date();

  // Checked before the rate limiter so a typo does not use up an hourly attempt.
  const customLocalPart = opts?.localPart?.trim().toLowerCase();
  if (customLocalPart) {
    if (!isValidCustomLocalPart(customLocalPart)) {
      throw new AppError(
        400,
        "INVALID_LOCAL_PART",
        "Address name must be 2–64 lowercase letters, numbers, dots, hyphens, or underscores, without leading/trailing punctuation or consecutive dots.",
      );
    }
    if (isReservedLocalPart(customLocalPart)) {
      throw new AppError(
        400,
        "RESERVED_LOCAL_PART",
        "That address name is reserved and cannot be used.",
      );
    }
  }

  const rateLimit = await consumeRateLimit(db, {
    ...RATE_LIMIT_PRESETS.inbox_create,
    identifierHash: validUserId,
    now,
  });
  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((rateLimit.resetAt.getTime() - now.getTime()) / 1_000),
    );
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many inbox creation attempts. Please try again later.",
      true,
      { "Retry-After": String(retryAfterSeconds) },
    );
  }

  return db.withTransaction(async (tx) => {
    await tx.query("SELECT id FROM service_state WHERE id = 1 FOR UPDATE");

    const userResult = await tx.query<{ id: string; status: string }>(
      "SELECT id, status FROM users WHERE id = $1 FOR UPDATE",
      [validUserId],
    );
    const userRow = userResult.rows[0];
    if (!userRow || userRow.status !== "active") {
      throw new AppError(403, "ACCOUNT_DISABLED", "Account is not active.");
    }

    await assertProvisioningAllowed(tx, env);

    const globalCountResult = await tx.query<{ count: number | string }>(
      "SELECT COUNT(*)::int AS count FROM inboxes WHERE status = 'active'",
    );
    const globalActiveCount = Number(globalCountResult.rows[0]?.count ?? 0);
    if (globalActiveCount >= env.MAX_ACTIVE_INBOXES_GLOBAL) {
      throw new AppError(
        409,
        "GLOBAL_INBOX_CAP_REACHED",
        "The service has reached its maximum number of active inboxes.",
      );
    }

    const userCountResult = await tx.query<{ count: number | string }>(
      "SELECT COUNT(*)::int AS count FROM inboxes WHERE user_id = $1 AND status = 'active'",
      [validUserId],
    );
    const userActiveCount = Number(userCountResult.rows[0]?.count ?? 0);
    if (userActiveCount >= env.MAX_INBOXES_PER_ACCOUNT) {
      throw new AppError(
        409,
        "ACCOUNT_INBOX_CAP_REACHED",
        "You have reached the maximum number of active inboxes for your account.",
      );
    }

    const generator = opts?.generateLocalPart ?? generateRandomLocalPart;

    for (let attempt = 0; attempt < MAX_LOCAL_PART_ATTEMPTS; attempt += 1) {
      const localPart = customLocalPart || generator().trim().toLowerCase();
      if (!customLocalPart && !isValidGeneratedLocalPart(localPart)) {
        throw new AppError(
          500,
          "ADDRESS_ALLOCATION_FAILED",
          "Temporary error allocating address. Please try again.",
          true,
        );
      }

      const inboxId = randomUUID();
      let insertedRow: InboxRow | undefined;
      await tx.exec("SAVEPOINT inbox_insert_sp");
      try {
        const inserted = await tx.query<InboxRow>(
          `
            INSERT INTO inboxes (id, user_id, local_part, status, created_at)
            VALUES ($1, $2, $3, 'active', $4)
            RETURNING id, user_id, local_part, status, created_at, deleted_at
          `,
          [inboxId, validUserId, localPart, now.toISOString()],
        );
        await tx.exec("RELEASE SAVEPOINT inbox_insert_sp");
        insertedRow = inserted.rows[0];
      } catch (error) {
        await tx.exec("ROLLBACK TO SAVEPOINT inbox_insert_sp");
        await tx.exec("RELEASE SAVEPOINT inbox_insert_sp");
        if (isUniqueViolation(error)) {
          if (customLocalPart) {
            throw new AppError(
              409,
              "ADDRESS_ALREADY_TAKEN",
              "That address is already in use or was previously deleted.",
            );
          }
          continue;
        }
        throw error;
      }

      if (!insertedRow) {
        throw new AppError(
          503,
          "ADDRESS_ALLOCATION_FAILED",
          "Temporary error allocating address. Please try again.",
          true,
        );
      }

      await tx.query("UPDATE service_state SET updated_at = $1 WHERE id = 1", [now.toISOString()]);
      return toInboxSummary(insertedRow, 0, env);
    }

    throw new AppError(
      503,
      "ADDRESS_ALLOCATION_FAILED",
      "Temporary error allocating address. Please try again.",
      true,
    );
  });
}

export async function listUserInboxes(
  db: DbQueryable,
  env: InboxEnv,
  userId: string,
): Promise<InboxSummary[]> {
  const validUserId = assertValidUuid(userId, "user");
  const result = await db.query<InboxRow>(
    `
      SELECT
        i.id,
        i.user_id,
        i.local_part,
        i.status,
        i.created_at,
        i.deleted_at,
        COUNT(m.id)::int AS message_count
      FROM inboxes i
      LEFT JOIN messages m ON m.inbox_id = i.id
      WHERE i.user_id = $1 AND i.status = 'active'
      GROUP BY i.id
      ORDER BY i.created_at DESC, i.id DESC
    `,
    [validUserId],
  );

  return result.rows.map((row) => toInboxSummary(row, Number(row.message_count ?? 0), env));
}

export async function listAllInboxesForOwner(
  db: DbClient,
  env: InboxEnv,
  ownerUserId: string,
  opts?: { includeDeleted?: boolean },
): Promise<InboxSummary[]> {
  const validOwnerUserId = assertValidUuid(ownerUserId, "user");
  const includeDeleted = opts?.includeDeleted === true;

  return db.withTransaction(async (tx) => {
    const result = includeDeleted
      ? await tx.query<InboxRow>(
          `
            SELECT
              i.id,
              i.user_id,
              u.email AS owner_email,
              i.local_part,
              i.status,
              i.created_at,
              i.deleted_at,
              COUNT(m.id)::int AS message_count
            FROM inboxes i
            JOIN users u ON u.id = i.user_id
            LEFT JOIN messages m ON m.inbox_id = i.id
            GROUP BY i.id, u.email
            ORDER BY i.created_at DESC, i.id DESC
          `,
        )
      : await tx.query<InboxRow>(
          `
            SELECT
              i.id,
              i.user_id,
              u.email AS owner_email,
              i.local_part,
              i.status,
              i.created_at,
              i.deleted_at,
              COUNT(m.id)::int AS message_count
            FROM inboxes i
            JOIN users u ON u.id = i.user_id
            LEFT JOIN messages m ON m.inbox_id = i.id
            WHERE i.status = 'active'
            GROUP BY i.id, u.email
            ORDER BY i.created_at DESC, i.id DESC
          `,
        );

    const items = result.rows.map((row) =>
      toInboxSummary(row, Number(row.message_count ?? 0), env),
    );

    await recordAuditEvent(tx, {
      actorUserId: validOwnerUserId,
      action: "owner.inbox_list_viewed",
      targetType: "inboxes",
      metadata: {
        includeDeleted,
        resultCount: items.length,
      },
    });

    return items;
  });
}

export async function getInboxSummary(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  actorUserId: string;
  asOwner: boolean;
}): Promise<InboxSummary> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");

  return params.db.withTransaction(async (tx) => {
    const inbox = await loadAccessibleInbox(tx, params.env, {
      inboxId: validInboxId,
      actorUserId: validActorUserId,
      asOwner: params.asOwner,
      includeMessageCount: true,
    });

    if (params.asOwner) {
      await recordAuditEvent(tx, {
        actorUserId: validActorUserId,
        action: "owner.inbox_viewed",
        targetType: "inbox",
        targetId: inbox.id,
        metadata: {
          ownerUserId: inbox.userId,
          inboxStatus: inbox.status,
        },
      });
    }

    return inbox;
  });
}

export async function getInboxMessages(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  actorUserId: string;
  asOwner: boolean;
  cursor?: string;
  limit?: number;
}): Promise<PaginatedMessages> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");

  const limit = params.limit ?? DEFAULT_MESSAGES_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MESSAGES_PAGE_LIMIT) {
    throw new AppError(
      400,
      "INVALID_LIMIT",
      `Limit must be an integer between 1 and ${MAX_MESSAGES_PAGE_LIMIT}.`,
    );
  }

  const decodedCursor = params.cursor ? decodeCursor(params.cursor) : null;

  const loadInbox = (queryable: DbQueryable) =>
    loadAccessibleInbox(queryable, params.env, {
      inboxId: validInboxId,
      actorUserId: validActorUserId,
      asOwner: params.asOwner,
      includeMessageCount: true,
    });

  // Checks ownership itself, so it is safe to run alongside loadInbox instead of after it.
  const loadRows = (queryable: DbQueryable) =>
    queryable.query<MessageSummaryRow>(
      `
        SELECT
          m.id,
          m.inbox_id,
          m.received_at,
          to_char(m.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at_cursor,
          m.envelope_from,
          m.sender,
          m.subject,
          m.body_truncated,
          m.raw_size_bytes,
          m.auth_summary_json,
          (octet_length(m.sanitized_html) > 0) AS has_html,
          CASE WHEN jsonb_typeof(m.attachments_json) = 'array' THEN jsonb_array_length(m.attachments_json) ELSE 0 END AS attachment_count,
          CASE WHEN jsonb_typeof(m.extracted_candidates_json->'otps') = 'array' THEN jsonb_array_length(m.extracted_candidates_json->'otps') ELSE 0 END AS otp_count,
          CASE WHEN jsonb_typeof(m.extracted_candidates_json->'links') = 'array' THEN jsonb_array_length(m.extracted_candidates_json->'links') ELSE 0 END AS link_count
        FROM messages m
        JOIN inboxes i ON i.id = m.inbox_id
        WHERE m.inbox_id = $1
          AND ($5::uuid IS NULL OR (i.user_id = $5::uuid AND i.status = 'active'))
          AND ($2::timestamptz IS NULL OR (m.received_at, m.id) < ($2::timestamptz, $3::uuid))
        ORDER BY m.received_at DESC, m.id DESC
        LIMIT $4
      `,
      [
        validInboxId,
        decodedCursor?.receivedAt ?? null,
        decodedCursor?.id ?? null,
        limit + 1,
        params.asOwner ? null : validActorUserId,
      ],
    );

  const toPage = (inbox: InboxSummary, rows: MessageSummaryRow[]): PaginatedMessages => {
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow
        ? encodeCursor({
            receivedAt: lastRow.received_at_cursor,
            id: lastRow.id,
          })
        : null;

    const messages: MessageSummary[] = pageRows.map((row) => ({
      id: row.id,
      inboxId: row.inbox_id,
      receivedAt: toIsoString(row.received_at),
      envelopeFrom: row.envelope_from ?? null,
      sender: row.sender ?? null,
      subject: row.subject ?? null,
      bodyTruncated: Boolean(row.body_truncated),
      rawSizeBytes: Number(row.raw_size_bytes),
      attachmentCount: Number(row.attachment_count ?? 0),
      hasHtml: Boolean(row.has_html),
      otpCount: Number(row.otp_count ?? 0),
      linkCount: Number(row.link_count ?? 0),
      authSummary: normalizeAuthSummary(row.auth_summary_json),
    }));

    return {
      inbox,
      messages,
      nextCursor,
      messageCount: inbox.messageCount,
      maxMessages: inbox.maxMessages,
      evictionWarning: inbox.evictionWarning,
    };
  };

  if (!params.asOwner) {
    const [inbox, result] = await Promise.all([loadInbox(params.db), loadRows(params.db)]);
    return toPage(inbox, result.rows);
  }

  return params.db.withTransaction(async (tx) => {
    const inbox = await loadInbox(tx);
    const page = toPage(inbox, (await loadRows(tx)).rows);
    await recordAuditEvent(tx, {
      actorUserId: validActorUserId,
      action: "owner.inbox_viewed",
      targetType: "inbox",
      targetId: inbox.id,
      metadata: {
        ownerUserId: inbox.userId,
        returnedCount: page.messages.length,
        hasCursor: Boolean(decodedCursor),
      },
    });
    return page;
  });
}

const MESSAGE_DETAIL_COLUMNS = `
  m.id,
  m.inbox_id,
  m.received_at,
  m.envelope_from,
  m.sender,
  m.subject,
  m.headers_json,
  m.auth_summary_json,
  m.text_body,
  m.sanitized_html,
  m.body_truncated,
  m.attachments_json,
  m.extracted_candidates_json,
  m.raw_size_bytes
`;

export async function getMessageDetail(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  messageId: string;
  actorUserId: string;
  asOwner: boolean;
}): Promise<MessageDetail> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validMessageId = assertValidUuid(params.messageId, "message");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");

  if (!params.asOwner) {
    const result = await params.db.query<MessageDetailRow>(
      `
        SELECT ${MESSAGE_DETAIL_COLUMNS}
        FROM messages m
        JOIN inboxes i ON i.id = m.inbox_id
        WHERE m.id = $1 AND m.inbox_id = $2 AND i.user_id = $3 AND i.status = 'active'
      `,
      [validMessageId, validInboxId, validActorUserId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    }
    return mapMessageDetailRow(row);
  }

  return params.db.withTransaction(async (tx) => {
    const inbox = await loadAccessibleInbox(tx, params.env, {
      inboxId: validInboxId,
      actorUserId: validActorUserId,
      asOwner: true,
      includeMessageCount: false,
    });

    const result = await tx.query<MessageDetailRow>(
      `
        SELECT ${MESSAGE_DETAIL_COLUMNS}
        FROM messages m
        WHERE m.id = $1 AND m.inbox_id = $2
      `,
      [validMessageId, validInboxId],
    );

    const row = result.rows[0];
    if (!row) {
      throw new AppError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    }

    await recordAuditEvent(tx, {
      actorUserId: validActorUserId,
      action: "owner.message_read",
      targetType: "message",
      targetId: row.id,
      metadata: {
        inboxId: inbox.id,
        ownerUserId: inbox.userId,
      },
    });

    return mapMessageDetailRow(row);
  });
}

export async function deleteMessage(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  messageId: string;
  actorUserId: string;
  asOwner: boolean;
}): Promise<DeleteMessageResult> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validMessageId = assertValidUuid(params.messageId, "message");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");

  if (!params.asOwner) {
    const deleted = await params.db.query<{ id: string }>(
      `
        DELETE FROM messages m
        USING inboxes i
        WHERE m.id = $1
          AND m.inbox_id = $2
          AND i.id = m.inbox_id
          AND i.user_id = $3
          AND i.status = 'active'
        RETURNING m.id
      `,
      [validMessageId, validInboxId, validActorUserId],
    );
    if (deleted.rows.length === 0) {
      throw new AppError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    }
    return { deleted: true, id: validMessageId, inboxId: validInboxId };
  }

  return params.db.withTransaction(async (tx) => {
    const inboxResult = await tx.query<{ id: string; user_id: string; status: string }>(
      "SELECT id, user_id, status FROM inboxes WHERE id = $1 FOR UPDATE",
      [validInboxId],
    );
    const inboxRow = inboxResult.rows[0];
    if (!inboxRow) {
      throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
    }

    const deleted = await tx.query<{ id: string }>(
      "DELETE FROM messages WHERE id = $1 AND inbox_id = $2 RETURNING id",
      [validMessageId, validInboxId],
    );
    if (deleted.rows.length === 0) {
      throw new AppError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    }

    await recordAuditEvent(tx, {
      actorUserId: validActorUserId,
      action: "owner.message_deleted",
      targetType: "message",
      targetId: validMessageId,
      metadata: {
        inboxId: validInboxId,
        ownerUserId: inboxRow.user_id,
      },
    });

    return {
      deleted: true,
      id: validMessageId,
      inboxId: validInboxId,
    };
  });
}

/** Deletes every message in an inbox. The inbox stays active and keeps receiving mail. */
export async function clearInboxMessages(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  actorUserId: string;
  asOwner: boolean;
}): Promise<ClearInboxMessagesResult> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");

  if (!params.asOwner) {
    // One statement checks access and deletes, and still tells "empty" apart from "not yours".
    const result = await params.db.query<{ found: number; deleted: number }>(
      `
        WITH target AS (
          SELECT id FROM inboxes WHERE id = $1 AND user_id = $2 AND status = 'active'
        ),
        cleared AS (
          DELETE FROM messages WHERE inbox_id IN (SELECT id FROM target) RETURNING 1
        )
        SELECT
          (SELECT COUNT(*)::int FROM target) AS found,
          (SELECT COUNT(*)::int FROM cleared) AS deleted
      `,
      [validInboxId, validActorUserId],
    );
    const row = result.rows[0];
    if (!row || Number(row.found) === 0) {
      throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
    }
    return {
      cleared: true,
      inboxId: validInboxId,
      deletedMessageCount: Number(row.deleted),
    };
  }

  return params.db.withTransaction(async (tx) => {
    const inboxResult = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM inboxes WHERE id = $1 FOR UPDATE",
      [validInboxId],
    );
    const inboxRow = inboxResult.rows[0];
    if (!inboxRow) {
      throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
    }

    const deleted = await tx.query("DELETE FROM messages WHERE inbox_id = $1", [validInboxId]);
    const deletedMessageCount = deleted.rowCount ?? 0;

    await recordAuditEvent(tx, {
      actorUserId: validActorUserId,
      action: "owner.inbox_messages_cleared",
      targetType: "inbox",
      targetId: validInboxId,
      metadata: {
        ownerUserId: inboxRow.user_id,
        deletedMessageCount,
      },
    });

    return { cleared: true, inboxId: validInboxId, deletedMessageCount };
  });
}

export async function deleteInbox(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  actorUserId: string;
  asOwner: boolean;
  now?: Date;
}): Promise<DeleteInboxResult> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");
  const deletedAt = (params.now ?? new Date()).toISOString();

  return params.db.withTransaction(async (tx) => {
    const inboxResult = await tx.query<{
      id: string;
      user_id: string;
      local_part: string;
      status: string;
    }>("SELECT id, user_id, local_part, status FROM inboxes WHERE id = $1 FOR UPDATE", [
      validInboxId,
    ]);
    const inboxRow = inboxResult.rows[0];
    if (
      !inboxRow ||
      inboxRow.status === "deleted" ||
      (!params.asOwner && inboxRow.user_id !== validActorUserId)
    ) {
      throw new AppError(404, "INBOX_NOT_FOUND", "Inbox not found.");
    }

    const deletedMessages = await tx.query("DELETE FROM messages WHERE inbox_id = $1", [
      validInboxId,
    ]);
    await tx.query("UPDATE inboxes SET status = 'deleted', deleted_at = $1 WHERE id = $2", [
      deletedAt,
      validInboxId,
    ]);

    const deletedMessageCount = deletedMessages.rowCount ?? 0;

    if (params.asOwner) {
      await recordAuditEvent(tx, {
        actorUserId: validActorUserId,
        action: "owner.inbox_deleted",
        targetType: "inbox",
        targetId: validInboxId,
        metadata: {
          ownerUserId: inboxRow.user_id,
          deletedMessageCount,
        },
      });
    }

    return {
      deleted: true,
      id: validInboxId,
      address: `${inboxRow.local_part}@${params.env.MAIL_DOMAIN}`,
      deletedAt,
      deletedMessageCount,
      addressReserved: true,
    };
  });
}
