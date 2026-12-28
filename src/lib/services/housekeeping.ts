import { timingSafeEqual } from "node:crypto";
import { AUDIT_RETENTION_DAYS, INVITE_REQUEST_RETENTION_DAYS } from "@persistent-mail/shared";
import type { DbClient } from "@/lib/db/client";

const BEARER_PREFIX = "Bearer ";
const REVOKED_DEVICE_RETENTION_DAYS = 30;

export interface HousekeepingResult {
  executedAt: string;
  deleted: {
    inviteRequests: number;
    auditEvents: number;
    inviteCodes: number;
    webhookNonces: number;
    rateLimits: number;
    devicePairingCodes: number;
    deviceTokens: number;
  };
}

export function verifyCronSecret(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader || expectedSecret.length === 0 || !authHeader.startsWith(BEARER_PREFIX)) {
    return false;
  }

  const providedToken = authHeader.slice(BEARER_PREFIX.length);
  if (providedToken.length === 0) {
    return false;
  }

  const providedBuffer = Buffer.from(providedToken, "utf8");
  const expectedBuffer = Buffer.from(expectedSecret, "utf8");
  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

export async function runHousekeeping(
  db: DbClient,
  now: Date = new Date(),
): Promise<HousekeepingResult> {
  const nowIso = now.toISOString();
  const inviteRequestCutoffIso = new Date(
    now.getTime() - INVITE_REQUEST_RETENTION_DAYS * 86_400_000,
  ).toISOString();
  const auditEventCutoffIso = new Date(
    now.getTime() - AUDIT_RETENTION_DAYS * 86_400_000,
  ).toISOString();

  const pairingCodeCutoffIso = new Date(now.getTime() - 86_400_000).toISOString();
  const deviceTokenCutoffIso = new Date(
    now.getTime() - REVOKED_DEVICE_RETENTION_DAYS * 86_400_000,
  ).toISOString();

  return db.withTransaction(async (tx) => {
    const inviteRequests = await tx.query("DELETE FROM invite_requests WHERE created_at < $1", [
      inviteRequestCutoffIso,
    ]);
    const auditEvents = await tx.query("DELETE FROM audit_events WHERE created_at < $1", [
      auditEventCutoffIso,
    ]);
    const inviteCodes = await tx.query("DELETE FROM invite_codes WHERE expires_at < $1", [nowIso]);
    const webhookNonces = await tx.query("DELETE FROM webhook_nonces WHERE expires_at < $1", [
      nowIso,
    ]);
    const rateLimits = await tx.query("DELETE FROM rate_limits WHERE expires_at < $1", [nowIso]);
    const devicePairingCodes = await tx.query(
      "DELETE FROM device_pairing_codes WHERE expires_at < $1 OR consumed_at < $1",
      [pairingCodeCutoffIso],
    );
    const deviceTokens = await tx.query("DELETE FROM device_tokens WHERE revoked_at < $1", [
      deviceTokenCutoffIso,
    ]);

    // Intentionally never deletes from `messages` or `inboxes`.
    return {
      executedAt: nowIso,
      deleted: {
        inviteRequests: inviteRequests.rowCount ?? 0,
        auditEvents: auditEvents.rowCount ?? 0,
        inviteCodes: inviteCodes.rowCount ?? 0,
        webhookNonces: webhookNonces.rowCount ?? 0,
        rateLimits: rateLimits.rowCount ?? 0,
        devicePairingCodes: devicePairingCodes.rowCount ?? 0,
        deviceTokens: deviceTokens.rowCount ?? 0,
      },
    };
  });
}
