import { RATE_LIMIT_BUCKET_TTL_HOURS } from "@persistent-mail/shared";
import type { DbQueryable } from "@/lib/db/client";

export interface RateLimitPreset {
  scope: string;
  limit: number;
  windowSeconds: number;
}

export const RATE_LIMIT_PRESETS = {
  invite_request: {
    scope: "invite_request",
    limit: 3,
    windowSeconds: 86_400,
  },
  invite_redeem_fail: {
    scope: "invite_redeem_fail",
    limit: 5,
    windowSeconds: 3_600,
  },
  inbox_create: {
    scope: "inbox_create",
    limit: 30,
    windowSeconds: 3_600,
  },
  export: {
    scope: "export",
    limit: 10,
    windowSeconds: 60,
  },
  push_subscribe: {
    scope: "push_subscribe",
    limit: 30,
    windowSeconds: 3_600,
  },
  push_send: {
    scope: "push_send",
    limit: 20,
    windowSeconds: 600,
  },
  device_pairing_code: {
    scope: "device_pairing_code",
    limit: 10,
    windowSeconds: 3_600,
  },
  device_pair: {
    scope: "device_pair",
    limit: 10,
    windowSeconds: 3_600,
  },
  device_push: {
    scope: "device_push",
    limit: 30,
    windowSeconds: 3_600,
  },
  owner_mutation: {
    scope: "owner_mutation",
    limit: 60,
    windowSeconds: 60,
  },
} as const satisfies Record<string, RateLimitPreset>;

export interface RateLimitOptions {
  scope: string;
  identifierHash: string;
  limit: number;
  windowSeconds: number;
  now?: Date;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  resetAt: Date;
}

const MIN_BUCKET_TTL_SECONDS = RATE_LIMIT_BUCKET_TTL_HOURS * 3_600;

function computeWindow(
  windowSeconds: number,
  now: Date,
): {
  windowStart: Date;
  resetAt: Date;
  expiresAt: Date;
} {
  const windowMs = windowSeconds * 1_000;
  const windowStartMs = Math.floor(now.getTime() / windowMs) * windowMs;
  const bucketTtlMs = Math.max(windowSeconds, MIN_BUCKET_TTL_SECONDS) * 1_000;

  return {
    windowStart: new Date(windowStartMs),
    resetAt: new Date(windowStartMs + windowMs),
    expiresAt: new Date(windowStartMs + bucketTtlMs),
  };
}

export async function consumeRateLimit(
  db: DbQueryable,
  opts: RateLimitOptions,
): Promise<RateLimitResult> {
  const { windowStart, resetAt, expiresAt } = computeWindow(
    opts.windowSeconds,
    opts.now ?? new Date(),
  );

  const result = await db.query<{ count: number }>(
    `
      INSERT INTO rate_limits (scope, identifier_hash, window_start, count, expires_at)
      VALUES ($1, $2, $3, 1, $4)
      ON CONFLICT (scope, identifier_hash, window_start)
      DO UPDATE SET
        count = rate_limits.count + 1,
        expires_at = GREATEST(rate_limits.expires_at, EXCLUDED.expires_at)
      RETURNING count
    `,
    [opts.scope, opts.identifierHash, windowStart.toISOString(), expiresAt.toISOString()],
  );

  const count = Number(result.rows[0]?.count ?? 1);
  return {
    allowed: count <= opts.limit,
    count,
    limit: opts.limit,
    remaining: Math.max(0, opts.limit - count),
    resetAt,
  };
}

export async function getRateLimitCount(
  db: DbQueryable,
  opts: RateLimitOptions,
): Promise<RateLimitResult> {
  const { windowStart, resetAt } = computeWindow(opts.windowSeconds, opts.now ?? new Date());

  const result = await db.query<{ count: number }>(
    `
      SELECT count
      FROM rate_limits
      WHERE scope = $1 AND identifier_hash = $2 AND window_start = $3
    `,
    [opts.scope, opts.identifierHash, windowStart.toISOString()],
  );

  const count = Number(result.rows[0]?.count ?? 0);
  return {
    allowed: count < opts.limit,
    count,
    limit: opts.limit,
    remaining: Math.max(0, opts.limit - count),
    resetAt,
  };
}
