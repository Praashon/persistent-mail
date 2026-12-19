import type { DbClient } from "@/lib/db/client";
import { type DatabaseUsage, getDatabaseUsage } from "@/lib/db/quota";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  enforceOwnerMutationLimit,
  type InviteRecord,
  type InviteRequestRecord,
  toIsoString,
} from "@/lib/services/invites";
import { z } from "zod";

const uuidSchema = z.string().uuid();
const auditCursorSchema = z.object({
  createdAt: z.string().datetime(),
  id: z.string().uuid(),
});

const DEFAULT_AUDIT_PAGE_SIZE = 50;
const MAX_AUDIT_PAGE_SIZE = 100;

export interface OwnerOverview {
  databaseUsage: DatabaseUsage | null;
  providerError: string | null;
  counts: {
    totalUsers: number;
    activeUsers: number;
    activeInboxes: number;
    deletedInboxes: number;
    totalMessages: number;
    pendingRequests: number;
    activeInvites: number;
  };
  limits: {
    maxAccounts: number;
    maxInboxesPerAccount: number;
    maxActiveInboxesGlobal: number;
    maxMessagesPerInbox: number;
    maxRawEmailBytes: number;
    maxStoredBodyBytes: number;
    provisioningStopPct: number;
    writePausePct: number;
  };
}

export interface OwnerUserRecord {
  id: string;
  oauthProvider: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
  disclosureAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeInboxCount: number;
}

export interface AuditEventRecord {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

interface InviteRow extends Record<string, unknown> {
  id: string;
  created_by_user_id: string;
  created_at: string | Date;
  expires_at: string | Date;
  redeemed_at: string | Date | null;
  redeemed_by_user_id: string | null;
}

interface InviteRequestRow extends Record<string, unknown> {
  id: string;
  contact_method: "email" | "phone";
  contact_value: string;
  note: string | null;
  status: "pending" | "approved" | "declined";
  created_at: string | Date;
  resolved_at: string | Date | null;
  resolved_by_user_id: string | null;
}

interface OwnerUserRow extends Record<string, unknown> {
  id: string;
  oauth_provider: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
  disclosure_accepted_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  active_inbox_count: string;
}

interface AuditEventRow extends Record<string, unknown> {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata_json: Record<string, unknown> | null;
  created_at: string | Date;
}

function assertUuid(id: string, label: string): string {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} identifier.`);
  }
  return parsed.data;
}

function mapInviteRow(row: InviteRow, now: Date): InviteRecord {
  const expiresAtIso = toIsoString(row.expires_at);
  const redeemedAtIso = row.redeemed_at ? toIsoString(row.redeemed_at) : null;
  const status: InviteRecord["status"] = redeemedAtIso
    ? "redeemed"
    : new Date(expiresAtIso).getTime() <= now.getTime()
      ? "expired"
      : "active";

  return {
    id: row.id,
    createdByUserId: row.created_by_user_id,
    createdAt: toIsoString(row.created_at),
    expiresAt: expiresAtIso,
    redeemedAt: redeemedAtIso,
    redeemedByUserId: row.redeemed_by_user_id,
    status,
  };
}

function mapInviteRequestRow(row: InviteRequestRow): InviteRequestRecord {
  return {
    id: row.id,
    contactMethod: row.contact_method,
    contactValue: row.contact_value,
    note: row.note,
    status: row.status,
    createdAt: toIsoString(row.created_at),
    resolvedAt: row.resolved_at ? toIsoString(row.resolved_at) : null,
    resolvedByUserId: row.resolved_by_user_id,
  };
}

function encodeAuditCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), "utf8").toString("base64url");
}

function decodeAuditCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = auditCursorSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new AppError(400, "INVALID_CURSOR", "Invalid pagination cursor.");
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(400, "INVALID_CURSOR", "Invalid pagination cursor.");
  }
}

export async function getOwnerOverview(
  db: DbClient,
  env: Pick<
    AppEnv,
    | "DB_QUOTA_BYTES"
    | "QUOTA_PROVISIONING_STOP_PCT"
    | "QUOTA_WRITE_PAUSE_PCT"
    | "MAX_ACCOUNTS"
    | "MAX_INBOXES_PER_ACCOUNT"
    | "MAX_ACTIVE_INBOXES_GLOBAL"
    | "MAX_MESSAGES_PER_INBOX"
    | "MAX_RAW_EMAIL_BYTES"
    | "MAX_STORED_BODY_BYTES"
  >,
  opts?: { now?: Date },
): Promise<OwnerOverview> {
  const now = opts?.now ?? new Date();
  let databaseUsage: DatabaseUsage | null = null;
  let providerError: string | null = null;

  try {
    databaseUsage = await getDatabaseUsage(db, env);
  } catch {
    providerError = "Unable to retrieve database storage usage.";
  }

  const countsResult = await db.query<{
    total_users: string;
    active_users: string;
    active_inboxes: string;
    deleted_inboxes: string;
    total_messages: string;
    pending_requests: string;
    active_invites: string;
  }>(
    `
      SELECT
        (SELECT COUNT(*)::text FROM users) AS total_users,
        (SELECT COUNT(*)::text FROM users WHERE status = 'active') AS active_users,
        (SELECT COUNT(*)::text FROM inboxes WHERE status = 'active') AS active_inboxes,
        (SELECT COUNT(*)::text FROM inboxes WHERE status = 'deleted') AS deleted_inboxes,
        (SELECT COUNT(*)::text FROM messages) AS total_messages,
        (SELECT COUNT(*)::text FROM invite_requests WHERE status = 'pending') AS pending_requests,
        (
          SELECT COUNT(*)::text
          FROM invite_codes
          WHERE redeemed_at IS NULL AND expires_at > $1
        ) AS active_invites
    `,
    [now.toISOString()],
  );
  const row = countsResult.rows[0];

  return {
    databaseUsage,
    providerError,
    counts: {
      totalUsers: Number(row?.total_users ?? 0),
      activeUsers: Number(row?.active_users ?? 0),
      activeInboxes: Number(row?.active_inboxes ?? 0),
      deletedInboxes: Number(row?.deleted_inboxes ?? 0),
      totalMessages: Number(row?.total_messages ?? 0),
      pendingRequests: Number(row?.pending_requests ?? 0),
      activeInvites: Number(row?.active_invites ?? 0),
    },
    limits: {
      maxAccounts: env.MAX_ACCOUNTS,
      maxInboxesPerAccount: env.MAX_INBOXES_PER_ACCOUNT,
      maxActiveInboxesGlobal: env.MAX_ACTIVE_INBOXES_GLOBAL,
      maxMessagesPerInbox: env.MAX_MESSAGES_PER_INBOX,
      maxRawEmailBytes: env.MAX_RAW_EMAIL_BYTES,
      maxStoredBodyBytes: env.MAX_STORED_BODY_BYTES,
      provisioningStopPct: env.QUOTA_PROVISIONING_STOP_PCT,
      writePausePct: env.QUOTA_WRITE_PAUSE_PCT,
    },
  };
}

export async function listInviteCodes(
  db: DbClient,
  opts?: { now?: Date },
): Promise<InviteRecord[]> {
  const now = opts?.now ?? new Date();
  const result = await db.query<InviteRow>(
    `
      SELECT id, created_by_user_id, created_at, expires_at, redeemed_at, redeemed_by_user_id
      FROM invite_codes
      ORDER BY created_at DESC, id DESC
    `,
  );
  return result.rows.map((row) => mapInviteRow(row, now));
}

export async function revokeInviteCode(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET">,
  ownerUserId: string,
  inviteId: string,
  opts?: { now?: Date },
): Promise<{ id: string; revoked: true }> {
  const validId = assertUuid(inviteId, "invite");
  const now = opts?.now ?? new Date();
  await enforceOwnerMutationLimit(db, env, ownerUserId, now);

  await db.withTransaction(async (tx) => {
    const deleted = await tx.query<{ id: string }>(
      `
        DELETE FROM invite_codes
        WHERE id = $1 AND redeemed_at IS NULL
        RETURNING id
      `,
      [validId],
    );

    if (!deleted.rows[0]) {
      const existing = await tx.query<{ redeemed_at: string | Date | null }>(
        "SELECT redeemed_at FROM invite_codes WHERE id = $1 LIMIT 1",
        [validId],
      );
      if (existing.rows[0]?.redeemed_at) {
        throw new AppError(
          409,
          "INVITE_ALREADY_REDEEMED",
          "Redeemed invite codes cannot be revoked.",
        );
      }
      throw new AppError(404, "INVITE_NOT_FOUND", "Invite code not found.");
    }

    await recordAuditEvent(tx, {
      actorUserId: ownerUserId,
      action: "invite.revoked",
      targetType: "invite_code",
      targetId: validId,
    });
  });

  return { id: validId, revoked: true };
}

export async function listInviteRequests(db: DbClient): Promise<InviteRequestRecord[]> {
  const result = await db.query<InviteRequestRow>(
    `
      SELECT id, contact_method, contact_value, note, status, created_at, resolved_at, resolved_by_user_id
      FROM invite_requests
      ORDER BY created_at DESC, id DESC
    `,
  );
  return result.rows.map(mapInviteRequestRow);
}

export async function resolveInviteRequest(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET">,
  ownerUserId: string,
  requestId: string,
  status: "approved" | "declined",
  opts?: { now?: Date },
): Promise<InviteRequestRecord> {
  const validId = assertUuid(requestId, "request");
  const now = opts?.now ?? new Date();
  await enforceOwnerMutationLimit(db, env, ownerUserId, now);

  return db.withTransaction(async (tx) => {
    const result = await tx.query<InviteRequestRow>(
      `
        UPDATE invite_requests
        SET status = $1, resolved_at = $2, resolved_by_user_id = $3
        WHERE id = $4
        RETURNING id, contact_method, contact_value, note, status, created_at, resolved_at, resolved_by_user_id
      `,
      [status, now.toISOString(), ownerUserId, validId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(404, "REQUEST_NOT_FOUND", "Invite request not found.");
    }

    await recordAuditEvent(tx, {
      actorUserId: ownerUserId,
      action: "request.resolved",
      targetType: "invite_request",
      targetId: validId,
      metadata: { status },
    });

    return mapInviteRequestRow(row);
  });
}

export async function deleteInviteRequest(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET">,
  ownerUserId: string,
  requestId: string,
  opts?: { now?: Date },
): Promise<{ id: string; deleted: true }> {
  const validId = assertUuid(requestId, "request");
  const now = opts?.now ?? new Date();
  await enforceOwnerMutationLimit(db, env, ownerUserId, now);

  await db.withTransaction(async (tx) => {
    const deleted = await tx.query<{ id: string }>(
      `
        DELETE FROM invite_requests
        WHERE id = $1
        RETURNING id
      `,
      [validId],
    );
    if (!deleted.rows[0]) {
      throw new AppError(404, "REQUEST_NOT_FOUND", "Invite request not found.");
    }

    await recordAuditEvent(tx, {
      actorUserId: ownerUserId,
      action: "request.deleted",
      targetType: "invite_request",
      targetId: validId,
    });
  });

  return { id: validId, deleted: true };
}

export async function listUsers(db: DbClient): Promise<OwnerUserRecord[]> {
  const result = await db.query<OwnerUserRow>(
    `
      SELECT
        u.id,
        u.oauth_provider,
        u.email,
        u.role,
        u.status,
        u.disclosure_accepted_at,
        u.created_at,
        u.updated_at,
        COUNT(i.id) FILTER (WHERE i.status = 'active')::text AS active_inbox_count
      FROM users u
      LEFT JOIN inboxes i ON i.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at ASC, u.id ASC
    `,
  );

  return result.rows.map((row) => ({
    id: row.id,
    oauthProvider: row.oauth_provider,
    email: row.email,
    role: row.role,
    status: row.status,
    disclosureAcceptedAt: row.disclosure_accepted_at
      ? toIsoString(row.disclosure_accepted_at)
      : null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    activeInboxCount: Number(row.active_inbox_count ?? 0),
  }));
}

export async function updateUserStatus(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET" | "MAX_ACCOUNTS">,
  ownerUserId: string,
  targetUserId: string,
  status: "active" | "disabled",
  opts?: { now?: Date },
): Promise<Omit<OwnerUserRecord, "activeInboxCount">> {
  const validId = assertUuid(targetUserId, "user");
  const now = opts?.now ?? new Date();
  await enforceOwnerMutationLimit(db, env, ownerUserId, now);

  return db.withTransaction(async (tx) => {
    await tx.query("SELECT id FROM service_state WHERE id = 1 FOR UPDATE");

    const targetResult = await tx.query<{
      id: string;
      oauth_provider: string;
      email: string;
      role: "owner" | "member";
      status: "active" | "disabled";
      disclosure_accepted_at: string | Date | null;
      created_at: string | Date;
    }>(
      `
        SELECT id, oauth_provider, email, role, status, disclosure_accepted_at, created_at
        FROM users
        WHERE id = $1
        FOR UPDATE
      `,
      [validId],
    );
    const target = targetResult.rows[0];
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    if (status === "disabled") {
      if (target.id === ownerUserId) {
        throw new AppError(400, "CANNOT_DISABLE_SELF", "You cannot disable your own account.");
      }
      if (target.role === "owner" && target.status === "active") {
        const ownerCountResult = await tx.query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM users WHERE role = 'owner' AND status = 'active'",
        );
        if (Number(ownerCountResult.rows[0]?.count ?? 0) <= 1) {
          throw new AppError(
            409,
            "SOLE_OWNER_PROTECTED",
            "Cannot disable the sole active owner account.",
          );
        }
      }
    } else if (target.status === "disabled") {
      const activeCountResult = await tx.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM users WHERE status = 'active'",
      );
      if (Number(activeCountResult.rows[0]?.count ?? 0) >= env.MAX_ACCOUNTS) {
        throw new AppError(
          409,
          "ACCOUNT_CAP_REACHED",
          "Cannot re-enable account because the maximum active account cap has been reached.",
        );
      }
    }

    const nowIso = now.toISOString();
    await tx.query(
      `
        UPDATE users
        SET status = $1, updated_at = $2
        WHERE id = $3
      `,
      [status, nowIso, validId],
    );

    await recordAuditEvent(tx, {
      actorUserId: ownerUserId,
      action: "user.status_updated",
      targetType: "user",
      targetId: validId,
      metadata: {
        previousStatus: target.status,
        status,
      },
    });

    return {
      id: target.id,
      oauthProvider: target.oauth_provider,
      email: target.email,
      role: target.role,
      status,
      disclosureAcceptedAt: target.disclosure_accepted_at
        ? toIsoString(target.disclosure_accepted_at)
        : null,
      createdAt: toIsoString(target.created_at),
      updatedAt: nowIso,
    };
  });
}

export async function listAuditEvents(
  db: DbClient,
  opts?: { cursor?: string | null; limit?: number },
): Promise<{ events: AuditEventRecord[]; nextCursor: string | null }> {
  const requestedLimit = opts?.limit ?? DEFAULT_AUDIT_PAGE_SIZE;
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
    throw new AppError(400, "INVALID_LIMIT", "Limit must be a positive integer.");
  }
  const limit = Math.min(requestedLimit, MAX_AUDIT_PAGE_SIZE);

  const cursor = opts?.cursor ? decodeAuditCursor(opts.cursor) : null;

  const result = cursor
    ? await db.query<AuditEventRow>(
        `
          SELECT
            a.id,
            a.actor_user_id,
            u.email AS actor_email,
            a.action,
            a.target_type,
            a.target_id,
            a.metadata_json,
            a.created_at
          FROM audit_events a
          LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE (a.created_at, a.id) < ($1::timestamptz, $2::uuid)
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT $3
        `,
        [cursor.createdAt, cursor.id, limit + 1],
      )
    : await db.query<AuditEventRow>(
        `
          SELECT
            a.id,
            a.actor_user_id,
            u.email AS actor_email,
            a.action,
            a.target_type,
            a.target_id,
            a.metadata_json,
            a.created_at
          FROM audit_events a
          LEFT JOIN users u ON u.id = a.actor_user_id
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT $1
        `,
        [limit + 1],
      );

  const hasMore = result.rows.length > limit;
  const pageRows = hasMore ? result.rows.slice(0, limit) : result.rows;
  const events: AuditEventRecord[] = pageRows.map((row) => ({
    id: row.id,
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    metadata: row.metadata_json ?? {},
    createdAt: toIsoString(row.created_at),
  }));

  const lastEvent = hasMore ? events[events.length - 1] : undefined;
  return {
    events,
    nextCursor: lastEvent ? encodeAuditCursor(lastEvent.createdAt, lastEvent.id) : null,
  };
}
