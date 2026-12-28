import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { GET as cronHousekeepingGet } from "@/app/api/cron/housekeeping/route";
import { POST as inviteRequestsPost } from "@/app/api/invite-requests/route";
import { POST as invitesRedeemPost } from "@/app/api/invites/redeem/route";
import { GET as ownerAuditGet } from "@/app/api/owner/audit/route";
import { DELETE as ownerInviteDelete } from "@/app/api/owner/invites/[id]/route";
import { GET as ownerInvitesGet, POST as ownerInvitesPost } from "@/app/api/owner/invites/route";
import { GET as ownerOverviewGet } from "@/app/api/owner/overview/route";
import {
  DELETE as ownerRequestDelete,
  PATCH as ownerRequestPatch,
} from "@/app/api/owner/requests/[id]/route";
import { GET as ownerRequestsGet } from "@/app/api/owner/requests/route";
import { PATCH as ownerUserPatch } from "@/app/api/owner/users/[id]/route";
import { GET as ownerUsersGet } from "@/app/api/owner/users/route";
import {
  requireActiveUser,
  requireOwner,
  requirePendingInviteSession,
  setSessionProviderForTests,
} from "@/lib/auth/session";
import { createPGliteDbClient, type DbClient, setDbForTests } from "@/lib/db/client";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { type AppEnv, parseEnv, resetEnvForTests } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { runHousekeeping, verifyCronSecret } from "@/lib/services/housekeeping";
import {
  createInviteCode,
  hashInviteCode,
  normalizeInviteCode,
  redeemInviteCode,
  resolveOAuthIdentity,
  submitInviteRequest,
} from "@/lib/services/invites";
import {
  getOwnerOverview,
  listAuditEvents,
  listInviteCodes,
  updateUserStatus,
} from "@/lib/services/owner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MIGRATION_PATH = path.resolve(process.cwd(), "db/migrations/0001_initial_schema.sql");

function makeTestEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ENV: "test",
    DATABASE_URL: "pglite://memory",
    AUTH_SECRET: "test-auth-secret-value-at-least-32-chars",
    AUTH_GOOGLE_ID: "test-google-client-id",
    AUTH_GOOGLE_SECRET: "test-google-client-secret",
    OWNER_EMAIL: "owner@example.com",
    MAIL_DOMAIN: "in.example.com",
    EMAIL_WEBHOOK_SECRET: "test-webhook-secret",
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "test-turnstile-site-key",
    MAX_ACCOUNTS: "10",
    MAX_INBOXES_PER_ACCOUNT: "5",
    MAX_ACTIVE_INBOXES_GLOBAL: "50",
    MAX_MESSAGES_PER_INBOX: "100",
    MAX_RAW_EMAIL_BYTES: "2097152",
    MAX_STORED_BODY_BYTES: "65536",
    CRON_SECRET: "test-cron-secret-value",
    DB_QUOTA_BYTES: "1000000000",
    QUOTA_PROVISIONING_STOP_PCT: "75",
    QUOTA_WRITE_PAUSE_PCT: "90",
    ...overrides,
  };
}

async function setupTestDb(): Promise<DbClient> {
  const db = createPGliteDbClient("memory");
  const sql = await readFile(MIGRATION_PATH, "utf8");
  await db.exec(sql);
  return db;
}

describe("identity, invites, owner controls, and housekeeping", () => {
  let db: DbClient;
  let env: AppEnv;
  let originalEnv: NodeJS.ProcessEnv;
  let migrationSql: string;

  beforeEach(async () => {
    originalEnv = { ...process.env };
    const envValues = makeTestEnv();
    for (const [key, value] of Object.entries(envValues)) {
      process.env[key] = value;
    }
    resetEnvForTests();
    env = parseEnv(envValues);
    if (!migrationSql) {
      migrationSql = await readFile(MIGRATION_PATH, "utf8");
    }
    db = createPGliteDbClient("memory");
    await db.exec(migrationSql);
    setDbForTests(db);
    setDatabaseBytesOverrideForTests(100_000_000); // 10%
    setSessionProviderForTests(null);
  });

  afterEach(async () => {
    setSessionProviderForTests(null);
    setDatabaseBytesOverrideForTests(null);
    setDbForTests(null);
    vi.restoreAllMocks();
    process.env = originalEnv;
    resetEnvForTests();
    await db.close();
  });

  describe("resolveOAuthIdentity & owner bootstrap", () => {
    it("bootstraps the allowlisted owner atomically and is idempotent on subsequent sign-ins", async () => {
      const first = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "google-owner-sub",
        email: "  OWNER@Example.COM  ",
        emailVerified: true,
      });

      expect(first.status).toBe("active");
      if (first.status !== "active") {
        return;
      }
      expect(first.user.role).toBe("owner");
      expect(first.user.email).toBe("owner@example.com");

      const row = await db.query<{
        role: string;
        disclosure_accepted_at: string | Date | null;
      }>("SELECT role, disclosure_accepted_at FROM users WHERE id = $1", [first.user.id]);
      expect(row.rows[0]?.role).toBe("owner");
      expect(row.rows[0]?.disclosure_accepted_at).not.toBeNull();

      const audits = await db.query<{ action: string; target_id: string }>(
        "SELECT action, target_id FROM audit_events",
      );
      expect(audits.rows).toHaveLength(1);
      expect(audits.rows[0]).toEqual({
        action: "owner.bootstrapped",
        target_id: first.user.id,
      });

      const second = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "google-owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      expect(second).toEqual(first);

      const auditsAfter = await db.query("SELECT id FROM audit_events");
      expect(auditsAfter.rows).toHaveLength(1);
    });

    it("rejects unverified emails, subject mismatches, disabled accounts, and enforces MAX_ACCOUNTS", async () => {
      const unverified = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "sub-1",
        email: "owner@example.com",
        emailVerified: false,
      });
      expect(unverified).toEqual({ status: "rejected", reason: "unverified_email" });

      const owner = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      expect(owner.status).toBe("active");

      const takeover = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "attacker-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      expect(takeover).toEqual({ status: "rejected", reason: "subject_mismatch" });

      await db.query("UPDATE users SET status = 'disabled' WHERE oauth_subject = 'owner-sub'");
      const disabled = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      expect(disabled).toEqual({ status: "rejected", reason: "account_disabled" });

      const unknown = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "guest-sub",
        email: "GUEST@example.com",
        emailVerified: true,
      });
      expect(unknown).toEqual({ status: "rejected", reason: "owner_only" });
      const guestCheck = await db.query("SELECT id FROM users WHERE email = 'guest@example.com'");
      expect(guestCheck.rows).toHaveLength(0);

      // A member row left over from invite mode must not get back in.
      await db.query(
        `
          INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
          VALUES ($1, 'google', 'old-member-sub', 'old-member@example.com', 'member', 'active')
        `,
        [randomUUID()],
      );
      const oldMember = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "old-member-sub",
        email: "old-member@example.com",
        emailVerified: true,
      });
      expect(oldMember).toEqual({ status: "rejected", reason: "owner_only" });

      // Fresh DB with MAX_ACCOUNTS = 1 already occupied
      const cappedDb = await setupTestDb();
      try {
        await cappedDb.query(
          `
            INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
            VALUES ($1, 'google', 'existing-sub', 'existing@example.com', 'member', 'active')
          `,
          [randomUUID()],
        );
        const capped = await resolveOAuthIdentity(
          cappedDb,
          { ...env, MAX_ACCOUNTS: 1 },
          {
            oauthProvider: "google",
            oauthSubject: "owner-sub-new",
            email: "owner@example.com",
            emailVerified: true,
          },
        );
        expect(capped).toEqual({ status: "rejected", reason: "account_cap_reached" });
      } finally {
        await cappedDb.close();
      }
    });
  });

  describe("invite creation and redemption", () => {
    it("creates hashed-only 160-bit invite codes and redeems normalized codes atomically", async () => {
      const ownerRes = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      if (ownerRes.status !== "active") {
        throw new Error("Expected active owner");
      }

      const now = new Date("2026-12-19T12:00:00.000Z");
      const { invite, rawCode } = await createInviteCode(db, env, ownerRes.user.id, { now });

      // PM- prefix + 32 Base32 chars (160 bits) in 8 groups of 4
      expect(rawCode).toMatch(/^PM(-[A-Z2-7]{4}){8}$/);
      expect(invite.status).toBe("active");
      expect(invite.expiresAt).toBe("2026-12-26T12:00:00.000Z");

      const stored = await db.query<{ code_hash: string }>(
        "SELECT code_hash FROM invite_codes WHERE id = $1",
        [invite.id],
      );
      expect(stored.rows[0]?.code_hash).toBe(hashInviteCode(rawCode));
      expect(stored.rows[0]?.code_hash).not.toContain(rawCode);

      const listedBefore = await listInviteCodes(db, { now });
      expect(listedBefore).toHaveLength(1);
      expect("code_hash" in (listedBefore[0] as unknown as Record<string, unknown>)).toBe(false);
      expect("rawCode" in (listedBefore[0] as unknown as Record<string, unknown>)).toBe(false);

      // Audit must never include raw invite code or normalized code
      const auditRows = await db.query<{ metadata_json: Record<string, unknown> }>(
        "SELECT metadata_json FROM audit_events WHERE action = 'invite.created'",
      );
      const serializedAudit = JSON.stringify(auditRows.rows);
      expect(serializedAudit).not.toContain(rawCode);
      expect(serializedAudit).not.toContain(normalizeInviteCode(rawCode));
      expect(serializedAudit).not.toContain(hashInviteCode(rawCode));

      // Redeem with lowercase, extra whitespace, and removed hyphens
      const messyCode = `  ${rawCode.toLowerCase().replace(/-/g, " ")}  `;
      const redeemed = await redeemInviteCode(db, env, {
        oauthSubject: "member-1-sub",
        email: "Member1@Example.com",
        rawCode: messyCode,
        disclosureAccepted: true,
        clientIp: "203.0.113.10",
        now: new Date("2026-12-20T12:00:00.000Z"),
      });

      expect(redeemed.user.email).toBe("member1@example.com");
      expect(redeemed.user.role).toBe("member");
      expect(redeemed.user.status).toBe("active");

      const listedAfter = await listInviteCodes(db, { now: new Date("2026-12-20T12:00:00.000Z") });
      expect(listedAfter[0]?.status).toBe("redeemed");
      expect(listedAfter[0]?.redeemedByUserId).toBe(redeemed.user.id);

      // Reuse must fail
      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "member-2-sub",
          email: "member2@example.com",
          rawCode,
          disclosureAccepted: true,
          clientIp: "203.0.113.11",
          now: new Date("2026-12-20T12:05:00.000Z"),
        }),
      ).rejects.toMatchObject({ status: 400, code: "INVALID_INVITE" });

      const redeemAudits = await db.query("SELECT metadata_json FROM audit_events");
      expect(JSON.stringify(redeemAudits.rows)).not.toContain(rawCode);
      expect(JSON.stringify(redeemAudits.rows)).not.toContain(hashInviteCode(rawCode));
    });

    it("enforces disclosure, expiration, duplicate identity, account cap, 75% quota, and 5/hr failed rate limit", async () => {
      const ownerRes = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      if (ownerRes.status !== "active") {
        throw new Error("Expected active owner");
      }

      const now = new Date("2026-12-19T12:00:00.000Z");
      const { rawCode } = await createInviteCode(db, env, ownerRes.user.id, { now });

      // Disclosure required
      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "m-sub",
          email: "m@example.com",
          rawCode,
          disclosureAccepted: false,
          clientIp: "198.51.100.1",
          now,
        }),
      ).rejects.toMatchObject({ status: 400, code: "DISCLOSURE_REQUIRED" });

      // Expired code
      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "m-sub",
          email: "m@example.com",
          rawCode,
          disclosureAccepted: true,
          clientIp: "198.51.100.2",
          now: new Date("2026-12-27T12:00:00.000Z"),
        }),
      ).rejects.toMatchObject({ status: 400, code: "INVALID_INVITE" });

      // Duplicate identity
      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "owner-sub",
          email: "owner@example.com",
          rawCode,
          disclosureAccepted: true,
          clientIp: "198.51.100.3",
          now,
        }),
      ).rejects.toMatchObject({ status: 409, code: "ACCOUNT_EXISTS" });

      // Account cap
      await expect(
        redeemInviteCode(
          db,
          { ...env, MAX_ACCOUNTS: 1 },
          {
            oauthSubject: "new-sub",
            email: "new@example.com",
            rawCode,
            disclosureAccepted: true,
            clientIp: "198.51.100.4",
            now,
          },
        ),
      ).rejects.toMatchObject({ status: 409, code: "ACCOUNT_CAP_REACHED" });

      // 75% DB quota pause
      setDatabaseBytesOverrideForTests(750_000_000);
      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "new-sub",
          email: "new@example.com",
          rawCode,
          disclosureAccepted: true,
          clientIp: "198.51.100.5",
          now,
        }),
      ).rejects.toMatchObject({ status: 503, code: "QUOTA_PROVISIONING_PAUSED" });

      setDatabaseBytesOverrideForTests(100_000_000);

      // 5 failed redemptions / hour per hashed IP -> 6th returns 429
      const attackerIp = "198.51.100.99";
      for (let i = 0; i < 5; i += 1) {
        await expect(
          redeemInviteCode(db, env, {
            oauthSubject: `sub-${i}`,
            email: `user${i}@example.com`,
            rawCode: "PM-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-2222-3333",
            disclosureAccepted: true,
            clientIp: attackerIp,
            now,
          }),
        ).rejects.toMatchObject({ status: 400, code: "INVALID_INVITE" });
      }

      await expect(
        redeemInviteCode(db, env, {
          oauthSubject: "sub-blocked",
          email: "blocked@example.com",
          rawCode,
          disclosureAccepted: true,
          clientIp: attackerIp,
          now,
        }),
      ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });

      const rateLimitRows = await db.query<{ identifier_hash: string }>(
        "SELECT identifier_hash FROM rate_limits",
      );
      expect(JSON.stringify(rateLimitRows.rows)).not.toContain(attackerIp);

      // Invite code should still be unredeemed after failed quota/cap/rate-limit checks
      const inviteRow = await db.query<{ redeemed_at: string | null }>(
        "SELECT redeemed_at FROM invite_codes",
      );
      expect(inviteRow.rows[0]?.redeemed_at).toBeNull();
    });
  });

  describe("invite requests & Turnstile", () => {
    it("enforces Turnstile verification and 3/24h per-IP rate limiting without storing raw IP", async () => {
      const now = new Date("2026-12-19T12:00:00.000Z");
      const failingFetch = vi.fn(async () =>
        Response.json({ success: false, "error-codes": ["invalid-input-response"] }),
      );

      await expect(
        submitInviteRequest(db, env, {
          contactMethod: "email",
          contactValue: "applicant@example.com",
          note: "Hello",
          turnstileToken: "bad-token",
          clientIp: "203.0.113.55",
          fetchImpl: failingFetch,
          now,
        }),
      ).rejects.toMatchObject({ status: 400, code: "TURNSTILE_FAILED" });

      const afterFailure = await db.query("SELECT id FROM invite_requests");
      expect(afterFailure.rows).toHaveLength(0);

      const passingFetch = vi.fn(async () => Response.json({ success: true }));
      for (let i = 0; i < 3; i += 1) {
        const created = await submitInviteRequest(db, env, {
          contactMethod: i === 2 ? "phone" : "email",
          contactValue: i === 2 ? "+1 555-010-2000" : `applicant${i}@example.com`,
          note: `Request ${i}`,
          turnstileToken: "ok-token",
          clientIp: "203.0.113.55",
          fetchImpl: passingFetch,
          now,
        });
        expect(created.status).toBe("pending");
      }

      await expect(
        submitInviteRequest(db, env, {
          contactMethod: "email",
          contactValue: "fourth@example.com",
          turnstileToken: "ok-token",
          clientIp: "203.0.113.55",
          fetchImpl: passingFetch,
          now,
        }),
      ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });

      const rlRows = await db.query("SELECT identifier_hash FROM rate_limits");
      expect(JSON.stringify(rlRows.rows)).not.toContain("203.0.113.55");
    });
  });

  describe("session guards and API RBAC", () => {
    it("enforces requireActiveUser, requireOwner, and requirePendingInviteSession", async () => {
      setSessionProviderForTests(async () => ({}));
      await expect(requireActiveUser()).rejects.toMatchObject({
        status: 401,
        code: "UNAUTHORIZED",
      });
      await expect(requirePendingInviteSession()).rejects.toMatchObject({
        status: 401,
        code: "UNAUTHORIZED",
      });

      setSessionProviderForTests(async () => ({
        pendingInvite: { oauthSubject: "p-sub", email: "p@example.com", needsInvite: true },
      }));
      await expect(requireActiveUser()).rejects.toMatchObject({
        status: 401,
        code: "UNAUTHORIZED",
      });
      await expect(requirePendingInviteSession()).resolves.toMatchObject({
        oauthSubject: "p-sub",
        needsInvite: true,
      });

      setSessionProviderForTests(async () => ({
        user: { id: randomUUID(), email: "d@example.com", role: "member", status: "disabled" },
      }));
      await expect(requireActiveUser()).rejects.toMatchObject({
        status: 403,
        code: "ACCOUNT_DISABLED",
      });

      setSessionProviderForTests(async () => ({
        user: { id: randomUUID(), email: "m@example.com", role: "member", status: "active" },
      }));
      await expect(requireOwner()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("protects every /api/owner/* route and executes owner lifecycle actions with audit logging", async () => {
      const ownerRes = await resolveOAuthIdentity(db, env, {
        oauthProvider: "google",
        oauthSubject: "owner-sub",
        email: "owner@example.com",
        emailVerified: true,
      });
      if (ownerRes.status !== "active") {
        throw new Error("Expected active owner");
      }

      const memberId = randomUUID();
      await db.query(
        `
          INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status, disclosure_accepted_at)
          VALUES ($1, 'google', 'member-sub', 'member@example.com', 'member', 'active', NOW())
        `,
        [memberId],
      );

      const dummyId = randomUUID();
      const ownerCalls = () => [
        ownerOverviewGet(),
        ownerInvitesGet(),
        ownerInvitesPost(),
        ownerInviteDelete(new Request("http://localhost"), {
          params: Promise.resolve({ id: dummyId }),
        }),
        ownerRequestsGet(),
        ownerRequestPatch(
          new Request("http://localhost", {
            method: "PATCH",
            body: JSON.stringify({ status: "approved" }),
          }),
          { params: Promise.resolve({ id: dummyId }) },
        ),
        ownerRequestDelete(new Request("http://localhost", { method: "DELETE" }), {
          params: Promise.resolve({ id: dummyId }),
        }),
        ownerUsersGet(),
        ownerUserPatch(
          new Request("http://localhost", {
            method: "PATCH",
            body: JSON.stringify({ status: "disabled" }),
          }),
          { params: Promise.resolve({ id: memberId }) },
        ),
        ownerAuditGet(new Request("http://localhost/api/owner/audit?limit=10")),
      ];

      // 401 when unauthenticated
      setSessionProviderForTests(async () => ({}));
      for (const promise of ownerCalls()) {
        const res = await promise;
        expect(res.status).toBe(401);
      }

      // 403 when signed in as member
      setSessionProviderForTests(async () => ({
        user: { id: memberId, email: "member@example.com", role: "member", status: "active" },
      }));
      for (const promise of ownerCalls()) {
        const res = await promise;
        expect(res.status).toBe(403);
      }

      // 403 when owner account is disabled
      setSessionProviderForTests(async () => ({
        user: {
          id: ownerRes.user.id,
          email: "owner@example.com",
          role: "owner",
          status: "disabled",
        },
      }));
      const disabledOwnerRes = await ownerOverviewGet();
      expect(disabledOwnerRes.status).toBe(403);

      // 200/201 flows for active owner
      setSessionProviderForTests(async () => ({ user: ownerRes.user }));

      // Create & revoke invite via routes
      const createInviteRes = await ownerInvitesPost();
      expect(createInviteRes.status).toBe(201);
      const createdInviteJson = (await createInviteRes.json()) as {
        invite: { id: string };
        rawCode: string;
      };
      expect(createdInviteJson.rawCode).toMatch(/^PM-/);

      const listInvitesRes = await ownerInvitesGet();
      expect(listInvitesRes.status).toBe(200);
      const listInvitesJson = (await listInvitesRes.json()) as {
        invites: Array<Record<string, unknown>>;
      };
      expect(listInvitesJson.invites).toHaveLength(1);
      expect(JSON.stringify(listInvitesJson)).not.toContain(createdInviteJson.rawCode);

      const revokeRes = await ownerInviteDelete(new Request("http://localhost"), {
        params: Promise.resolve({ id: createdInviteJson.invite.id }),
      });
      expect(revokeRes.status).toBe(200);

      // Stored invite request -> owner resolve -> owner delete
      const submittedRequest = await submitInviteRequest(db, env, {
        contactMethod: "email",
        contactValue: "friend@example.com",
        note: "Private test note",
        turnstileToken: "valid-token",
        clientIp: "192.0.2.44",
        fetchImpl: vi.fn(async () => Response.json({ success: true })),
      });

      const listReqsRes = await ownerRequestsGet();
      expect(listReqsRes.status).toBe(200);

      const resolveReqRes = await ownerRequestPatch(
        new Request("http://localhost", {
          method: "PATCH",
          body: JSON.stringify({ status: "approved" }),
        }),
        { params: Promise.resolve({ id: submittedRequest.id }) },
      );
      expect(resolveReqRes.status).toBe(200);

      const deleteReqRes = await ownerRequestDelete(new Request("http://localhost"), {
        params: Promise.resolve({ id: submittedRequest.id }),
      });
      expect(deleteReqRes.status).toBe(200);

      // Users list + status updates + sole-owner / self-lockout protections
      const usersRes = await ownerUsersGet();
      expect(usersRes.status).toBe(200);
      const usersJson = (await usersRes.json()) as { users: Array<{ id: string }> };
      expect(usersJson.users).toHaveLength(2);

      const selfDisableRes = await ownerUserPatch(
        new Request("http://localhost", {
          method: "PATCH",
          body: JSON.stringify({ status: "disabled" }),
        }),
        { params: Promise.resolve({ id: ownerRes.user.id }) },
      );
      expect(selfDisableRes.status).toBe(400);

      // Second owner trying to disable sole other active owner (self check vs sole owner check)
      await expect(
        updateUserStatus(db, env, memberId, ownerRes.user.id, "disabled"),
      ).rejects.toMatchObject({ status: 409, code: "SOLE_OWNER_PROTECTED" });

      const disableMemberRes = await ownerUserPatch(
        new Request("http://localhost", {
          method: "PATCH",
          body: JSON.stringify({ status: "disabled" }),
        }),
        { params: Promise.resolve({ id: memberId }) },
      );
      expect(disableMemberRes.status).toBe(200);

      // Overview & provider error fallback
      const overviewRes = await ownerOverviewGet();
      expect(overviewRes.status).toBe(200);
      const overviewJson = (await overviewRes.json()) as {
        counts: { totalUsers: number; activeUsers: number };
        providerError: string | null;
      };
      expect(overviewJson.counts.totalUsers).toBe(2);
      expect(overviewJson.counts.activeUsers).toBe(1);
      expect(overviewJson.providerError).toBeNull();

      const brokenDb: DbClient = {
        ...db,
        async query(text, params) {
          if (text.includes("pg_database_size")) {
            throw new Error("secret-db-connection-string-must-not-leak");
          }
          return db.query(text, params);
        },
      };
      setDatabaseBytesOverrideForTests(null);
      const fallbackOverview = await getOwnerOverview(brokenDb, env);
      expect(fallbackOverview.databaseUsage).toBeNull();
      expect(fallbackOverview.providerError).toBe("Unable to retrieve database storage usage.");
      expect(fallbackOverview.providerError).not.toContain("secret-db-connection-string");

      // Audit pagination & redaction check
      const page1Res = await ownerAuditGet(new Request("http://localhost/api/owner/audit?limit=2"));
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as {
        events: Array<{ action: string; metadata: Record<string, unknown> }>;
        nextCursor: string | null;
      };
      expect(page1.events).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();

      const page2 = await listAuditEvents(db, { cursor: page1.nextCursor, limit: 10 });
      expect(page2.events.length).toBeGreaterThanOrEqual(2);

      const allAudit = await listAuditEvents(db, { limit: 100 });
      const auditText = JSON.stringify(allAudit);
      expect(auditText).not.toContain(createdInviteJson.rawCode);
      expect(auditText).not.toContain("friend@example.com");
      expect(auditText).not.toContain("Private test note");

      const badCursorRes = await ownerAuditGet(
        new Request("http://localhost/api/owner/audit?cursor=not-valid-base64"),
      );
      expect(badCursorRes.status).toBe(400);

      expect(() => new AppError(400, "TEST", "ok")).not.toThrow();
    });
  });

  describe("personal mode disabled endpoints", () => {
    it("returns 404 from /api/invite-requests and /api/invites/redeem", async () => {
      // A leftover pending-invite session must not be able to redeem either.
      setSessionProviderForTests(async () => ({
        pendingInvite: { oauthSubject: "p-sub", email: "p@example.com", needsInvite: true },
      }));
      for (const post of [inviteRequestsPost, invitesRedeemPost]) {
        const res = await post();
        expect(res.status).toBe(404);
        expect(await res.json()).toMatchObject({ error: { code: "ENDPOINT_DISABLED" } });
      }
    });
  });

  describe("housekeeping and CRON_SECRET verification", () => {
    it("verifies CRON_SECRET in constant time and guards GET /api/cron/housekeeping", async () => {
      expect(verifyCronSecret(null, "secret-123")).toBe(false);
      expect(verifyCronSecret("Basic secret-123", "secret-123")).toBe(false);
      expect(verifyCronSecret("Bearer secret-12", "secret-123")).toBe(false);
      expect(verifyCronSecret("Bearer secret-124", "secret-123")).toBe(false);
      expect(verifyCronSecret("Bearer secret-123", "")).toBe(false);
      expect(verifyCronSecret("Bearer secret-123", "secret-123")).toBe(true);

      const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
      const denied = await cronHousekeepingGet(
        new Request("http://localhost/api/cron/housekeeping", {
          headers: { authorization: "Bearer wrong-secret" },
        }),
      );
      expect(denied.status).toBe(401);
      expect(info).not.toHaveBeenCalled();

      const allowed = await cronHousekeepingGet(
        new Request("http://localhost/api/cron/housekeeping", {
          headers: { authorization: `Bearer ${env.CRON_SECRET}` },
        }),
      );
      expect(allowed.status).toBe(200);
      expect(info.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
        {
          event: "housekeeping_complete",
          inviteRequests: 0,
          auditEvents: 0,
          inviteCodes: 0,
          webhookNonces: 0,
          rateLimits: 0,
        },
      ]);
    });

    it("deletes expired retention records while preserving ALL inboxes and messages", async () => {
      const now = new Date("2026-12-19T12:00:00.000Z");
      const old31Days = new Date(now.getTime() - 31 * 86_400_000).toISOString();
      const fresh29Days = new Date(now.getTime() - 29 * 86_400_000).toISOString();
      const old91Days = new Date(now.getTime() - 91 * 86_400_000).toISOString();
      const fresh89Days = new Date(now.getTime() - 89 * 86_400_000).toISOString();
      const expired = new Date(now.getTime() - 60_000).toISOString();
      const future = new Date(now.getTime() + 60_000).toISOString();
      const ancient = "2020-01-01T00:00:00.000Z";

      const ownerId = randomUUID();
      const inboxId = randomUUID();
      const messageId = randomUUID();

      await db.query(
        `
          INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
          VALUES ($1, 'google', 'hk-owner', 'hk-owner@example.com', 'owner', 'active')
        `,
        [ownerId],
      );
      await db.query(
        `
          INSERT INTO inboxes (id, user_id, local_part, status, created_at)
          VALUES ($1, $2, 'aaaaaaaaaaaaaaaaaaaaaaaaaa', 'active', $3)
        `,
        [inboxId, ownerId, ancient],
      );
      await db.query(
        `
          INSERT INTO messages (id, inbox_id, received_at, sender, subject, text_body, raw_size_bytes)
          VALUES ($1, $2, $3, 'sender@example.com', 'Old email', 'Keep forever', 120)
        `,
        [messageId, inboxId, ancient],
      );

      await db.query(
        `
          INSERT INTO invite_requests (id, contact_method, contact_value, status, created_at)
          VALUES ($1, 'email', 'old@example.com', 'pending', $2),
                 ($3, 'email', 'fresh@example.com', 'pending', $4)
        `,
        [randomUUID(), old31Days, randomUUID(), fresh29Days],
      );
      await db.query(
        `
          INSERT INTO audit_events (id, actor_user_id, action, target_type, created_at)
          VALUES ($1, $2, 'old.event', 'system', $3),
                 ($4, $2, 'fresh.event', 'system', $5)
        `,
        [randomUUID(), ownerId, old91Days, randomUUID(), fresh89Days],
      );
      await db.query(
        `
          INSERT INTO invite_codes (id, code_hash, created_by_user_id, created_at, expires_at)
          VALUES ($1, 'expired-hash', $2, $3, $4),
                 ($5, 'active-hash', $2, $3, $6)
        `,
        [randomUUID(), ownerId, ancient, expired, randomUUID(), future],
      );
      await db.query(
        `
          INSERT INTO webhook_nonces (nonce, request_timestamp, expires_at)
          VALUES ('expired-nonce', $1, $2),
                 ('active-nonce', $1, $3)
        `,
        [ancient, expired, future],
      );
      await db.query(
        `
          INSERT INTO rate_limits (scope, identifier_hash, window_start, count, expires_at)
          VALUES ('invite_request', 'expired-ip', $1, 1, $2),
                 ('invite_request', 'active-ip', $1, 1, $3)
        `,
        [ancient, expired, future],
      );

      const summary = await runHousekeeping(db, now);
      expect(summary.deleted).toEqual({
        inviteRequests: 1,
        auditEvents: 1,
        inviteCodes: 1,
        webhookNonces: 1,
        rateLimits: 1,
      });

      const remainingRequests = await db.query<{ contact_value: string }>(
        "SELECT contact_value FROM invite_requests",
      );
      expect(remainingRequests.rows.map((r) => r.contact_value)).toEqual(["fresh@example.com"]);

      const remainingAudits = await db.query<{ action: string }>("SELECT action FROM audit_events");
      expect(remainingAudits.rows.map((r) => r.action)).toEqual(["fresh.event"]);

      const remainingInvites = await db.query<{ code_hash: string }>(
        "SELECT code_hash FROM invite_codes",
      );
      expect(remainingInvites.rows.map((r) => r.code_hash)).toEqual(["active-hash"]);

      const remainingNonces = await db.query<{ nonce: string }>("SELECT nonce FROM webhook_nonces");
      expect(remainingNonces.rows.map((r) => r.nonce)).toEqual(["active-nonce"]);

      const remainingLimits = await db.query<{ identifier_hash: string }>(
        "SELECT identifier_hash FROM rate_limits",
      );
      expect(remainingLimits.rows.map((r) => r.identifier_hash)).toEqual(["active-ip"]);

      // Messages and inboxes must NEVER be deleted by housekeeping
      const remainingInboxes = await db.query<{ id: string }>("SELECT id FROM inboxes");
      expect(remainingInboxes.rows).toEqual([{ id: inboxId }]);

      const remainingMessages = await db.query<{ id: string }>("SELECT id FROM messages");
      expect(remainingMessages.rows).toEqual([{ id: messageId }]);
    });
  });
});
