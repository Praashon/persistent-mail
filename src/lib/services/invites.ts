import { createHash, randomBytes, randomUUID } from "node:crypto";
import { INVITE_EXPIRY_DAYS } from "@persistent-mail/shared";
import type { DbClient, DbQueryable } from "@/lib/db/client";
import { assertProvisioningAllowed } from "@/lib/db/quota";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { recordAuditEvent } from "@/lib/security/audit";
import { hashClientIdentifier } from "@/lib/security/client-ip";
import { consumeRateLimit, getRateLimitCount, RATE_LIMIT_PRESETS } from "@/lib/security/rate-limit";
import { verifyTurnstileToken } from "@/lib/security/turnstile";
import { z } from "zod";

const INVITE_CODE_ENTROPY_BYTES = 20; // 160 bits
const INVITE_BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MAX_NOTE_LENGTH = 500;
const MIN_NORMALIZED_INVITE_LENGTH = 16;
const MAX_NORMALIZED_INVITE_LENGTH = 128;

export interface ActiveUserRecord {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active";
}

export interface ResolveOAuthIdentityInput {
  oauthProvider: string;
  oauthSubject: string;
  email: string;
  emailVerified?: boolean | null;
  now?: Date;
}

export type ResolveOAuthIdentityResult =
  | { status: "active"; user: ActiveUserRecord }
  | {
      status: "rejected";
      reason:
        | "unverified_email"
        | "invalid_identity"
        | "owner_only"
        | "account_disabled"
        | "subject_mismatch"
        | "account_cap_reached";
    };

export interface InviteRecord {
  id: string;
  createdByUserId: string;
  createdAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  redeemedByUserId: string | null;
  status: "active" | "redeemed" | "expired";
}

export interface InviteRequestRecord {
  id: string;
  contactMethod: "email" | "phone";
  contactValue: string;
  note: string | null;
  status: "pending" | "approved" | "declined";
  createdAt: string;
  resolvedAt: string | null;
  resolvedByUserId: string | null;
}

interface UserRow extends Record<string, unknown> {
  id: string;
  oauth_provider: string;
  oauth_subject: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
}

interface InviteCodeLockRow extends Record<string, unknown> {
  id: string;
  expires_at: string | Date;
  redeemed_at: string | Date | null;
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

class InvalidInviteSentinel extends Error {
  constructor() {
    super("INVALID_INVITE");
  }
}

export function retryAfterHeaders(resetAt: Date, now: Date): Record<string, string> {
  const seconds = Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1_000));
  return { "Retry-After": String(seconds) };
}

export function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function encodeUpperBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += INVITE_BASE32_ALPHABET[(value >>> (bits - 5)) & 31] ?? "";
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += INVITE_BASE32_ALPHABET[(value << (5 - bits)) & 31] ?? "";
  }

  return output;
}

export function normalizeInviteCode(rawCode: string): string {
  return rawCode
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function hashInviteCode(rawCode: string): string {
  const normalized = normalizeInviteCode(rawCode);
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function generateInviteCode(): { rawCode: string; codeHash: string } {
  const entropy = randomBytes(INVITE_CODE_ENTROPY_BYTES);
  const encoded = encodeUpperBase32(entropy); // 32 chars for 160 bits
  const groups = encoded.match(/.{1,4}/g) ?? [encoded];
  const rawCode = `PM-${groups.join("-")}`;
  const codeHash = hashInviteCode(rawCode);
  return { rawCode, codeHash };
}

export async function enforceOwnerMutationLimit(
  db: DbQueryable,
  env: Pick<AppEnv, "AUTH_SECRET">,
  ownerUserId: string,
  now: Date = new Date(),
): Promise<void> {
  const identifierHash = hashClientIdentifier("owner_mutation", ownerUserId, env.AUTH_SECRET);
  const result = await consumeRateLimit(db, {
    ...RATE_LIMIT_PRESETS.owner_mutation,
    identifierHash,
    now,
  });

  if (!result.allowed) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many owner actions. Please try again shortly.",
      true,
      retryAfterHeaders(result.resetAt, now),
    );
  }
}

const emailValidator = z.string().trim().email().max(254);

function validatePhoneValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 7 || trimmed.length > 24 || !/^\+?[0-9()\-\s.]{7,24}$/.test(trimmed)) {
    throw new AppError(400, "INVALID_CONTACT", "Please provide a valid phone number.");
  }
  const digitCount = trimmed.replace(/\D/g, "").length;
  if (digitCount < 7 || digitCount > 15) {
    throw new AppError(400, "INVALID_CONTACT", "Please provide a valid phone number.");
  }
  return trimmed;
}

export function validateInviteRequestContact(
  contactMethod: "email" | "phone",
  contactValue: string,
  note?: string | null,
): {
  contactMethod: "email" | "phone";
  contactValue: string;
  note: string | null;
} {
  let normalizedValue: string;
  if (contactMethod === "email") {
    const parsed = emailValidator.safeParse(contactValue);
    if (!parsed.success) {
      throw new AppError(400, "INVALID_CONTACT", "Please provide a valid email address.");
    }
    normalizedValue = parsed.data.toLowerCase();
  } else {
    normalizedValue = validatePhoneValue(contactValue);
  }

  let normalizedNote: string | null = null;
  if (typeof note === "string") {
    const trimmedNote = note.trim();
    if (trimmedNote.length > MAX_NOTE_LENGTH) {
      throw new AppError(
        400,
        "INVALID_NOTE",
        `Note must be at most ${MAX_NOTE_LENGTH} characters.`,
      );
    }
    normalizedNote = trimmedNote.length > 0 ? trimmedNote : null;
  }

  return {
    contactMethod,
    contactValue: normalizedValue,
    note: normalizedNote,
  };
}

function resolveExistingUser(
  bySubject: UserRow | undefined,
  byEmail: UserRow | undefined,
  oauthProvider: string,
): ResolveOAuthIdentityResult | null {
  if (bySubject) {
    if (bySubject.oauth_provider !== oauthProvider) {
      return { status: "rejected", reason: "subject_mismatch" };
    }
    if (bySubject.status !== "active") {
      return { status: "rejected", reason: "account_disabled" };
    }
    return {
      status: "active",
      user: {
        id: bySubject.id,
        email: bySubject.email,
        role: bySubject.role,
        status: "active",
      },
    };
  }

  if (byEmail) {
    return { status: "rejected", reason: "subject_mismatch" };
  }

  return null;
}

export async function resolveOAuthIdentity(
  db: DbClient,
  env: Pick<AppEnv, "OWNER_EMAIL" | "MAX_ACCOUNTS">,
  input: ResolveOAuthIdentityInput,
): Promise<ResolveOAuthIdentityResult> {
  if (input.emailVerified === false) {
    return { status: "rejected", reason: "unverified_email" };
  }

  const oauthProvider = input.oauthProvider.trim().toLowerCase();
  const oauthSubject = input.oauthSubject.trim();
  const parsedEmail = emailValidator.safeParse(input.email);

  if (oauthProvider.length === 0 || oauthSubject.length === 0 || !parsedEmail.success) {
    return { status: "rejected", reason: "invalid_identity" };
  }

  const email = parsedEmail.data.toLowerCase();
  // Checked before the user lookup so pre-existing member rows cannot sign in either.
  if (email !== env.OWNER_EMAIL.toLowerCase()) {
    return { status: "rejected", reason: "owner_only" };
  }
  const now = input.now ?? new Date();

  const existingBySubject = await db.query<UserRow>(
    `
      SELECT id, oauth_provider, oauth_subject, email, role, status
      FROM users
      WHERE oauth_subject = $1
      LIMIT 1
    `,
    [oauthSubject],
  );
  const existingByEmail = existingBySubject.rows[0]
    ? { rows: [] as UserRow[] }
    : await db.query<UserRow>(
        `
          SELECT id, oauth_provider, oauth_subject, email, role, status
          FROM users
          WHERE email = $1
          LIMIT 1
        `,
        [email],
      );

  const initialMatch = resolveExistingUser(
    existingBySubject.rows[0],
    existingByEmail.rows[0],
    oauthProvider,
  );
  if (initialMatch) {
    return initialMatch;
  }

  return db.withTransaction(async (tx) => {
    await tx.query("SELECT id FROM service_state WHERE id = 1 FOR UPDATE");

    const lockedBySubject = await tx.query<UserRow>(
      `
        SELECT id, oauth_provider, oauth_subject, email, role, status
        FROM users
        WHERE oauth_subject = $1
        LIMIT 1
      `,
      [oauthSubject],
    );
    const lockedByEmail = lockedBySubject.rows[0]
      ? { rows: [] as UserRow[] }
      : await tx.query<UserRow>(
          `
            SELECT id, oauth_provider, oauth_subject, email, role, status
            FROM users
            WHERE email = $1
            LIMIT 1
          `,
          [email],
        );

    const lockedMatch = resolveExistingUser(
      lockedBySubject.rows[0],
      lockedByEmail.rows[0],
      oauthProvider,
    );
    if (lockedMatch) {
      return lockedMatch;
    }

    const activeCountResult = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE status = 'active'",
    );
    const activeCount = Number(activeCountResult.rows[0]?.count ?? 0);
    if (activeCount >= env.MAX_ACCOUNTS) {
      return { status: "rejected", reason: "account_cap_reached" };
    }

    const id = randomUUID();
    const nowIso = now.toISOString();
    await tx.query(
      `
        INSERT INTO users (
          id,
          oauth_provider,
          oauth_subject,
          email,
          role,
          status,
          disclosure_accepted_at,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, 'owner', 'active', $5, $5, $5)
      `,
      [id, oauthProvider, oauthSubject, email, nowIso],
    );

    await recordAuditEvent(tx, {
      actorUserId: id,
      action: "owner.bootstrapped",
      targetType: "user",
      targetId: id,
      metadata: {
        role: "owner",
        oauthProvider,
      },
    });

    return {
      status: "active",
      user: {
        id,
        email,
        role: "owner",
        status: "active",
      },
    };
  });
}

export async function createInviteCode(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET">,
  ownerUserId: string,
  opts?: { now?: Date },
): Promise<{ invite: InviteRecord; rawCode: string }> {
  const now = opts?.now ?? new Date();
  await enforceOwnerMutationLimit(db, env, ownerUserId, now);

  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + INVITE_EXPIRY_DAYS * 86_400_000);
  const { rawCode, codeHash } = generateInviteCode();

  await db.withTransaction(async (tx) => {
    await tx.query(
      `
        INSERT INTO invite_codes (id, code_hash, created_by_user_id, created_at, expires_at)
        VALUES ($1, $2, $3, $4, $5)
      `,
      [id, codeHash, ownerUserId, now.toISOString(), expiresAt.toISOString()],
    );

    await recordAuditEvent(tx, {
      actorUserId: ownerUserId,
      action: "invite.created",
      targetType: "invite_code",
      targetId: id,
      metadata: {
        expiresAt: expiresAt.toISOString(),
      },
    });
  });

  return {
    invite: {
      id,
      createdByUserId: ownerUserId,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      redeemedAt: null,
      redeemedByUserId: null,
      status: "active",
    },
    rawCode,
  };
}

export interface RedeemInviteCodeInput {
  oauthProvider?: string;
  oauthSubject: string;
  email: string;
  rawCode: string;
  disclosureAccepted: boolean;
  clientIp: string;
  now?: Date;
}

export async function redeemInviteCode(
  db: DbClient,
  env: Pick<
    AppEnv,
    | "AUTH_SECRET"
    | "MAX_ACCOUNTS"
    | "DB_QUOTA_BYTES"
    | "QUOTA_PROVISIONING_STOP_PCT"
    | "QUOTA_WRITE_PAUSE_PCT"
  >,
  input: RedeemInviteCodeInput,
): Promise<{ user: ActiveUserRecord }> {
  if (input.disclosureAccepted !== true) {
    throw new AppError(
      400,
      "DISCLOSURE_REQUIRED",
      "You must acknowledge that the service owner can inspect all inboxes before creating an account.",
    );
  }

  const now = input.now ?? new Date();
  const ipHash = hashClientIdentifier("invite_redeem_fail", input.clientIp, env.AUTH_SECRET);

  const failStatus = await getRateLimitCount(db, {
    ...RATE_LIMIT_PRESETS.invite_redeem_fail,
    identifierHash: ipHash,
    now,
  });

  if (!failStatus.allowed) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many failed invite redemption attempts. Please try again later.",
      true,
      retryAfterHeaders(failStatus.resetAt, now),
    );
  }

  const oauthProvider = (input.oauthProvider ?? "google").trim().toLowerCase();
  const oauthSubject = input.oauthSubject.trim();
  const parsedEmail = emailValidator.safeParse(input.email);
  if (oauthProvider.length === 0 || oauthSubject.length === 0 || !parsedEmail.success) {
    throw new AppError(400, "INVALID_IDENTITY", "Invalid authenticated identity.");
  }
  const email = parsedEmail.data.toLowerCase();

  const normalizedCode = normalizeInviteCode(input.rawCode);
  if (
    normalizedCode.length < MIN_NORMALIZED_INVITE_LENGTH ||
    normalizedCode.length > MAX_NORMALIZED_INVITE_LENGTH
  ) {
    await consumeRateLimit(db, {
      ...RATE_LIMIT_PRESETS.invite_redeem_fail,
      identifierHash: ipHash,
      now,
    });
    throw new AppError(400, "INVALID_INVITE", "Invalid, expired, or already used invite code.");
  }

  const codeHash = createHash("sha256").update(normalizedCode, "utf8").digest("hex");

  try {
    return await db.withTransaction(async (tx) => {
      await tx.query("SELECT id FROM service_state WHERE id = 1 FOR UPDATE");
      await assertProvisioningAllowed(tx, env);

      const activeCountResult = await tx.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM users WHERE status = 'active'",
      );
      const activeCount = Number(activeCountResult.rows[0]?.count ?? 0);
      if (activeCount >= env.MAX_ACCOUNTS) {
        throw new AppError(
          409,
          "ACCOUNT_CAP_REACHED",
          "The service has reached its maximum number of active accounts.",
        );
      }

      const inviteResult = await tx.query<InviteCodeLockRow>(
        `
          SELECT id, expires_at, redeemed_at
          FROM invite_codes
          WHERE code_hash = $1
          FOR UPDATE
        `,
        [codeHash],
      );
      const inviteRow = inviteResult.rows[0];
      if (
        !inviteRow ||
        inviteRow.redeemed_at !== null ||
        new Date(inviteRow.expires_at).getTime() <= now.getTime()
      ) {
        throw new InvalidInviteSentinel();
      }

      const existingUser = await tx.query<{ id: string }>(
        `
          SELECT id
          FROM users
          WHERE oauth_subject = $1 OR email = $2
          LIMIT 1
        `,
        [oauthSubject, email],
      );
      if (existingUser.rows[0]) {
        throw new AppError(409, "ACCOUNT_EXISTS", "An account already exists for this identity.");
      }

      const userId = randomUUID();
      const nowIso = now.toISOString();

      await tx.query(
        `
          INSERT INTO users (
            id,
            oauth_provider,
            oauth_subject,
            email,
            role,
            status,
            disclosure_accepted_at,
            created_at,
            updated_at
          )
          VALUES ($1, $2, $3, $4, 'member', 'active', $5, $5, $5)
        `,
        [userId, oauthProvider, oauthSubject, email, nowIso],
      );

      await tx.query(
        `
          UPDATE invite_codes
          SET redeemed_at = $1, redeemed_by_user_id = $2
          WHERE id = $3
        `,
        [nowIso, userId, inviteRow.id],
      );

      await recordAuditEvent(tx, {
        actorUserId: userId,
        action: "invite.redeemed",
        targetType: "invite_code",
        targetId: inviteRow.id,
        metadata: {
          redeemedByUserId: userId,
          disclosureAccepted: true,
        },
      });

      return {
        user: {
          id: userId,
          email,
          role: "member",
          status: "active",
        },
      };
    });
  } catch (error) {
    if (error instanceof InvalidInviteSentinel) {
      await consumeRateLimit(db, {
        ...RATE_LIMIT_PRESETS.invite_redeem_fail,
        identifierHash: ipHash,
        now,
      });
      throw new AppError(400, "INVALID_INVITE", "Invalid, expired, or already used invite code.");
    }
    throw error;
  }
}

export interface SubmitInviteRequestInput {
  contactMethod: "email" | "phone";
  contactValue: string;
  note?: string | null;
  turnstileToken: string;
  clientIp: string;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export async function submitInviteRequest(
  db: DbClient,
  env: Pick<AppEnv, "AUTH_SECRET" | "TURNSTILE_SECRET_KEY">,
  input: SubmitInviteRequestInput,
): Promise<InviteRequestRecord> {
  const validated = validateInviteRequestContact(
    input.contactMethod,
    input.contactValue,
    input.note,
  );
  const now = input.now ?? new Date();

  const turnstile = await verifyTurnstileToken({
    token: input.turnstileToken,
    remoteIp: input.clientIp,
    secretKey: env.TURNSTILE_SECRET_KEY,
    fetchImpl: input.fetchImpl,
  });

  if (!turnstile.success) {
    throw new AppError(
      400,
      "TURNSTILE_FAILED",
      "Bot verification failed. Please complete the challenge and try again.",
    );
  }

  const ipHash = hashClientIdentifier("invite_request", input.clientIp, env.AUTH_SECRET);
  const limitResult = await consumeRateLimit(db, {
    ...RATE_LIMIT_PRESETS.invite_request,
    identifierHash: ipHash,
    now,
  });

  if (!limitResult.allowed) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many invite requests from this network. Please try again later.",
      true,
      retryAfterHeaders(limitResult.resetAt, now),
    );
  }

  const id = randomUUID();
  const result = await db.query<InviteRequestRow>(
    `
      INSERT INTO invite_requests (id, contact_method, contact_value, note, status, created_at)
      VALUES ($1, $2, $3, $4, 'pending', $5)
      RETURNING id, contact_method, contact_value, note, status, created_at, resolved_at, resolved_by_user_id
    `,
    [id, validated.contactMethod, validated.contactValue, validated.note, now.toISOString()],
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError(500, "INTERNAL_ERROR", "Failed to save invite request.", true);
  }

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
