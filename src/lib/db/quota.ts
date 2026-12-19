import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import type { DbQueryable } from "./client";

export interface DatabaseUsage {
  usedBytes: number;
  quotaBytes: number;
  usagePct: number;
  provisioningPaused: boolean;
  writesPaused: boolean;
  isOverride: boolean;
}

export type QuotaEnv = Pick<
  AppEnv,
  "DB_QUOTA_BYTES" | "QUOTA_PROVISIONING_STOP_PCT" | "QUOTA_WRITE_PAUSE_PCT"
>;

let databaseBytesOverride: number | null = null;

export function setDatabaseBytesOverrideForTests(bytes: number | null): void {
  databaseBytesOverride = bytes;
}

export async function getDatabaseUsage(db: DbQueryable, env: QuotaEnv): Promise<DatabaseUsage> {
  let usedBytes: number;
  let isOverride = false;

  if (databaseBytesOverride !== null) {
    usedBytes = databaseBytesOverride;
    isOverride = true;
  } else {
    const result = await db.query<{ size_bytes: string }>(
      "SELECT pg_database_size(current_database())::text AS size_bytes",
    );
    const raw = result.rows[0]?.size_bytes;
    const parsed = raw !== undefined ? Number(raw) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new AppError(
        503,
        "QUOTA_CHECK_FAILED",
        "Unable to determine database storage usage.",
        true,
      );
    }
    usedBytes = parsed;
  }

  const usagePct = (usedBytes / env.DB_QUOTA_BYTES) * 100;

  return {
    usedBytes,
    quotaBytes: env.DB_QUOTA_BYTES,
    usagePct,
    provisioningPaused: usagePct >= env.QUOTA_PROVISIONING_STOP_PCT,
    writesPaused: usagePct >= env.QUOTA_WRITE_PAUSE_PCT,
    isOverride,
  };
}

export async function assertProvisioningAllowed(
  db: DbQueryable,
  env: QuotaEnv,
): Promise<DatabaseUsage> {
  const usage = await getDatabaseUsage(db, env);
  if (usage.provisioningPaused) {
    throw new AppError(
      503,
      "QUOTA_PROVISIONING_PAUSED",
      "New account and inbox provisioning is temporarily paused due to database storage limits.",
      true,
    );
  }
  return usage;
}

export async function assertMessageWritesAllowed(
  db: DbQueryable,
  env: QuotaEnv,
): Promise<DatabaseUsage> {
  const usage = await getDatabaseUsage(db, env);
  if (usage.writesPaused) {
    throw new AppError(
      503,
      "QUOTA_WRITES_PAUSED",
      "Message storage is temporarily paused due to database storage limits.",
      true,
    );
  }
  return usage;
}
