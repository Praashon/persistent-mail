import { randomUUID } from "node:crypto";
import type { DbQueryable } from "@/lib/db/client";

const MAX_METADATA_JSON_BYTES = 2_048;
const MAX_STRING_LENGTH = 256;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 50;

const DISALLOWED_KEY_PATTERN =
  /(body|html|text|secret|token|password|cookie|authorization|invite_?code|raw_?code|client_?ip|raw_?ip|credential|private_?key|api_?key)/i;

const DISALLOWED_EXACT_KEYS = new Set([
  "code",
  "ip",
  "invite",
  "subject",
  "sender",
  "headers",
  "raw",
]);

export interface AuditEventInput {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

function isDisallowedKey(key: string): boolean {
  return DISALLOWED_EXACT_KEYS.has(key.toLowerCase()) || DISALLOWED_KEY_PATTERN.test(key);
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (depth >= MAX_DEPTH) {
    return "[truncated]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    let kept = 0;
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (kept >= MAX_OBJECT_KEYS) {
        break;
      }
      if (isDisallowedKey(key) || entryValue === undefined || typeof entryValue === "function") {
        continue;
      }
      clean[key] = sanitizeValue(entryValue, depth + 1);
      kept += 1;
    }
    return clean;
  }
  return undefined;
}

export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!metadata) {
    return {};
  }

  const sanitized = sanitizeValue(metadata, 0);
  const cleanObject =
    sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)
      ? (sanitized as Record<string, unknown>)
      : {};

  const serialized = JSON.stringify(cleanObject);
  if (Buffer.byteLength(serialized, "utf8") <= MAX_METADATA_JSON_BYTES) {
    return cleanObject;
  }

  return {
    truncated: true,
    originalKeyCount: Object.keys(cleanObject).length,
  };
}

export async function recordAuditEvent(
  txOrDb: DbQueryable,
  input: AuditEventInput,
): Promise<{ id: string }> {
  const id = randomUUID();
  const safeMetadata = sanitizeAuditMetadata(input.metadata);

  await txOrDb.query(
    `
      INSERT INTO audit_events (id, actor_user_id, action, target_type, target_id, metadata_json)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)
    `,
    [
      id,
      input.actorUserId ?? null,
      input.action,
      input.targetType,
      input.targetId ?? null,
      JSON.stringify(safeMetadata),
    ],
  );

  return { id };
}
