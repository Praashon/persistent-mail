import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PAIRING_CODE_TTL_SECONDS } from "@persistent-mail/shared";
import { z } from "zod";
import type { DbClient, DbQueryable } from "@/lib/db/client";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { recordAuditEvent } from "@/lib/security/audit";
import { hashClientIdentifier } from "@/lib/security/client-ip";
import {
  RATE_LIMIT_PRESETS,
  type RateLimitPreset,
  consumeRateLimit,
} from "@/lib/security/rate-limit";
import { assertValidUuid } from "@/lib/services/inboxes";

export const MAX_DEVICES = 10;
const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

export const pairDeviceSchema = z
  .object({
    code: z
      .string()
      .max(64)
      .transform((raw) => raw.replace(/[\s-]/g, "").toUpperCase())
      .pipe(z.string().regex(new RegExp(`^[${CROCKFORD_ALPHABET}]{16}$`))),
    // Control characters are refused because Postgres cannot store all of them.
    deviceLabel: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^\P{Cc}+$/u),
  })
  .strict();

/** The length matches the CHECK constraint in 0003_mobile_devices.sql. */
export const devicePushSchema = z
  .object({
    fcmToken: z
      .string()
      .min(20)
      .max(512)
      .regex(/^[\x21-\x7e]+$/)
      .nullable(),
    hideDetails: z.boolean().optional(),
  })
  .strict();

async function enforceRateLimit(
  db: DbQueryable,
  preset: RateLimitPreset,
  identifierHash: string,
): Promise<void> {
  const limit = await consumeRateLimit(db, { ...preset, identifierHash });
  if (!limit.allowed) {
    const seconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1_000));
    throw new AppError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", true, {
      "Retry-After": String(seconds),
    });
  }
}

/** Creates a single-use code. Only its hash is stored, so it cannot be shown again. */
export async function createPairingCode(
  db: DbClient,
  userId: string,
): Promise<{ code: string; expiresAt: string }> {
  await enforceRateLimit(db, RATE_LIMIT_PRESETS.device_pairing_code, userId);
  // 5 random bits for each of the 16 characters: 80 bits.
  const code = Array.from(randomBytes(16), (byte) => CROCKFORD_ALPHABET[byte & 31]).join("");
  const { rows } = await db.query<{ expires_at: string | Date }>(
    `
      INSERT INTO device_pairing_codes (id, user_id, code_hash, expires_at)
      VALUES ($1, $2, $3, NOW() + $4::int * INTERVAL '1 second')
      RETURNING expires_at
    `,
    [randomUUID(), userId, sha256Hex(code), PAIRING_CODE_TTL_SECONDS],
  );
  return {
    code: code.match(/.{4}/g)!.join("-"),
    expiresAt: new Date(rows[0]!.expires_at).toISOString(),
  };
}

/** Exchanges a code for a device token. This is the only time the token leaves the server. */
export async function pairDevice(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET" | "MAIL_DOMAIN">,
  input: z.output<typeof pairDeviceSchema> & { clientIp: string },
): Promise<{ deviceId: string; token: string; email: string; mailDomain: string }> {
  await enforceRateLimit(
    db,
    RATE_LIMIT_PRESETS.device_pair,
    hashClientIdentifier("device_pair", input.clientIp, env.AUTH_SECRET),
  );
  const invalidCode = () =>
    new AppError(400, "INVALID_PAIRING_CODE", "Invalid, expired, or already used pairing code.");
  const codeHash = sha256Hex(input.code);

  // An error rolls everything back, so a full or disabled account does not use up the code.
  return db.withTransaction(async (tx) => {
    // Locking the user row keeps the device limit exact when two devices pair at once.
    const owner = await tx.query<{ id: string; email: string; status: string }>(
      `
        SELECT u.id, u.email, u.status
        FROM device_pairing_codes c
        JOIN users u ON u.id = c.user_id
        WHERE c.code_hash = $1
        FOR UPDATE OF u
      `,
      [codeHash],
    );
    const user = owner.rows[0];
    const consumed = await tx.query(
      `
        UPDATE device_pairing_codes
        SET consumed_at = NOW()
        WHERE code_hash = $1 AND consumed_at IS NULL AND expires_at > NOW()
        RETURNING user_id
      `,
      [codeHash],
    );
    if (!user || consumed.rows.length === 0) {
      throw invalidCode();
    }
    if (user.status !== "active") {
      throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.");
    }
    const active = await tx.query<{ count: number }>(
      `
        SELECT COUNT(*)::int AS count
        FROM device_tokens
        WHERE user_id = $1 AND revoked_at IS NULL
      `,
      [user.id],
    );
    if (Number(active.rows[0]?.count ?? 0) >= MAX_DEVICES) {
      throw new AppError(
        409,
        "DEVICE_LIMIT",
        `This account already has ${MAX_DEVICES} paired devices. Revoke one first.`,
      );
    }

    const deviceId = randomUUID();
    const token = `pm_dev_${randomBytes(32).toString("base64url")}`;
    await tx.query(
      `
        INSERT INTO device_tokens (id, user_id, token_hash, device_label)
        VALUES ($1, $2, $3, $4)
      `,
      [deviceId, user.id, sha256Hex(token), input.deviceLabel],
    );
    await recordAuditEvent(tx, {
      actorUserId: user.id,
      action: "device_paired",
      targetType: "device",
      targetId: deviceId,
      metadata: { deviceLabel: input.deviceLabel },
    });
    return { deviceId, token, email: user.email, mailDomain: env.MAIL_DOMAIN };
  });
}

export interface PairedDevice {
  id: string;
  deviceLabel: string;
  hasPush: boolean;
  hideDetails: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export async function listDevices(db: DbClient, userId: string): Promise<PairedDevice[]> {
  const { rows } = await db.query<{
    id: string;
    device_label: string;
    has_push: boolean;
    hide_details: boolean;
    last_used_at: string | Date | null;
    created_at: string | Date;
  }>(
    `
      SELECT id, device_label, fcm_token IS NOT NULL AS has_push, hide_details,
             last_used_at, created_at
      FROM device_tokens
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY created_at DESC, id
      LIMIT $2
    `,
    [userId, MAX_DEVICES],
  );
  return rows.map((row) => ({
    id: row.id,
    deviceLabel: row.device_label,
    hasPush: row.has_push,
    hideDetails: row.hide_details,
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function revokeDevice(db: DbClient, userId: string, deviceId: string): Promise<void> {
  const id = assertValidUuid(deviceId, "device");
  await db.withTransaction(async (tx) => {
    const { rows } = await tx.query<{ device_label: string }>(
      `
        UPDATE device_tokens
        SET revoked_at = NOW(), fcm_token = NULL, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
        RETURNING device_label
      `,
      [id, userId],
    );
    if (!rows[0]) {
      throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
    }
    await recordAuditEvent(tx, {
      actorUserId: userId,
      action: "device_revoked",
      targetType: "device",
      targetId: id,
      metadata: { deviceLabel: rows[0].device_label },
    });
  });
}

export async function updateDevicePush(
  db: DbClient,
  userId: string,
  deviceId: string,
  { fcmToken, hideDetails }: z.output<typeof devicePushSchema>,
): Promise<{ hasPush: boolean; hideDetails: boolean }> {
  await enforceRateLimit(db, RATE_LIMIT_PRESETS.device_push, userId);
  return db.withTransaction(async (tx) => {
    // The same phone may have been paired before. Only its newest pairing keeps the push address.
    if (fcmToken !== null) {
      await tx.query(
        `
          UPDATE device_tokens
          SET fcm_token = NULL, updated_at = NOW()
          WHERE fcm_token = $1 AND id <> $2
        `,
        [fcmToken, deviceId],
      );
    }
    const { rows } = await tx.query<{ hide_details: boolean }>(
      `
        UPDATE device_tokens
        SET fcm_token = $1,
            hide_details = COALESCE($2::boolean, hide_details),
            updated_at = NOW()
        WHERE id = $3 AND user_id = $4 AND revoked_at IS NULL
        RETURNING hide_details
      `,
      [fcmToken, hideDetails ?? null, deviceId, userId],
    );
    if (!rows[0]) {
      throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
    }
    return { hasPush: fcmToken !== null, hideDetails: rows[0].hide_details };
  });
}
