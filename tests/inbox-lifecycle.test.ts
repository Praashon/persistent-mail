import { randomUUID } from "node:crypto";
import {
  DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL,
  DEFAULT_MAX_INBOXES_PER_ACCOUNT,
  isValidGeneratedLocalPart,
} from "@persistent-mail/shared";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DbClient, createPGliteDbClient, setDbForTests } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { resetEnvForTests } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { exportInbox } from "@/lib/services/export";
import {
  type InboxEnv,
  clearInboxMessages,
  computeEvictionWarning,
  createInbox,
  deleteInbox,
  deleteMessage,
  generateRandomLocalPart,
  getInboxMessages,
  getInboxSummary,
  getMessageDetail,
  listAllInboxesForOwner,
  listUserInboxes,
} from "@/lib/services/inboxes";

interface MockSessionUser {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
}

const mockSessionState: {
  user: MockSessionUser | null;
} = {
  user: null,
};

vi.mock("@/lib/auth/session", () => ({
  requireActiveUser: vi.fn(async () => {
    if (!mockSessionState.user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (mockSessionState.user.status !== "active") {
      throw new AppError(403, "ACCOUNT_DISABLED", "Account is disabled.");
    }
    return mockSessionState.user;
  }),
  requireOwner: vi.fn(async () => {
    if (!mockSessionState.user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (mockSessionState.user.status !== "active") {
      throw new AppError(403, "ACCOUNT_DISABLED", "Account is disabled.");
    }
    if (mockSessionState.user.role !== "owner") {
      throw new AppError(403, "FORBIDDEN", "Owner access required.");
    }
    return mockSessionState.user;
  }),
}));

import { GET as memberExportGet } from "@/app/api/inboxes/[id]/export/route";
import {
  DELETE as memberMessageDelete,
  GET as memberMessageGet,
} from "@/app/api/inboxes/[id]/messages/[messageId]/route";
import {
  DELETE as memberMessagesClear,
  GET as memberMessagesGet,
} from "@/app/api/inboxes/[id]/messages/route";
import { DELETE as memberInboxDelete, GET as memberInboxGet } from "@/app/api/inboxes/[id]/route";
import { GET as memberInboxesGet, POST as memberInboxesPost } from "@/app/api/inboxes/route";
import { GET as ownerExportGet } from "@/app/api/owner/inboxes/[id]/export/route";
import {
  DELETE as ownerMessageDelete,
  GET as ownerMessageGet,
} from "@/app/api/owner/inboxes/[id]/messages/[messageId]/route";
import {
  DELETE as ownerMessagesClear,
  GET as ownerMessagesGet,
} from "@/app/api/owner/inboxes/[id]/messages/route";
import {
  DELETE as ownerInboxDelete,
  GET as ownerInboxGet,
} from "@/app/api/owner/inboxes/[id]/route";
import { GET as ownerInboxesGet } from "@/app/api/owner/inboxes/route";

const TEST_ENV: InboxEnv = {
  MAIL_DOMAIN: "in.example.test",
  MAX_INBOXES_PER_ACCOUNT: 5,
  MAX_ACTIVE_INBOXES_GLOBAL: 50,
  MAX_MESSAGES_PER_INBOX: 100,
  DB_QUOTA_BYTES: 1_000_000_000,
  QUOTA_PROVISIONING_STOP_PCT: 75,
  QUOTA_WRITE_PAUSE_PCT: 90,
};

function configureProcessEnv(): void {
  Reflect.set(process.env, "NODE_ENV", "test");
  process.env.DATABASE_URL = "pglite://memory";
  process.env.AUTH_SECRET = "test-auth-secret-placeholder";
  process.env.AUTH_GOOGLE_ID = "test-google-id";
  process.env.AUTH_GOOGLE_SECRET = "test-google-secret";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.MAIL_DOMAIN = TEST_ENV.MAIL_DOMAIN;
  process.env.EMAIL_WEBHOOK_SECRET = "test-webhook-secret";
  process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-turnstile-site-key";
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.MAX_INBOXES_PER_ACCOUNT = String(TEST_ENV.MAX_INBOXES_PER_ACCOUNT);
  process.env.MAX_ACTIVE_INBOXES_GLOBAL = String(TEST_ENV.MAX_ACTIVE_INBOXES_GLOBAL);
  process.env.MAX_MESSAGES_PER_INBOX = String(TEST_ENV.MAX_MESSAGES_PER_INBOX);
  process.env.DB_QUOTA_BYTES = String(TEST_ENV.DB_QUOTA_BYTES);
  process.env.QUOTA_PROVISIONING_STOP_PCT = String(TEST_ENV.QUOTA_PROVISIONING_STOP_PCT);
  process.env.QUOTA_WRITE_PAUSE_PCT = String(TEST_ENV.QUOTA_WRITE_PAUSE_PCT);
  resetEnvForTests();
}

async function seedUser(
  db: DbClient,
  opts: {
    email: string;
    role?: "owner" | "member";
    status?: "active" | "disabled";
  },
): Promise<MockSessionUser> {
  const id = randomUUID();
  const role = opts.role ?? "member";
  const status = opts.status ?? "active";
  await db.query(
    `
      INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
      VALUES ($1, 'google', $2, $3, $4, $5)
    `,
    [id, `sub-${id}`, opts.email.toLowerCase(), role, status],
  );
  return { id, email: opts.email.toLowerCase(), role, status };
}

async function seedMessage(
  db: DbClient,
  opts: {
    id?: string;
    inboxId: string;
    receivedAt: Date | string;
    sender?: string;
    envelopeFrom?: string;
    subject?: string;
    textBody?: string;
    sanitizedHtml?: string;
    bodyTruncated?: boolean;
    rawSizeBytes?: number;
    attachmentsJson?: unknown[];
    authSummaryJson?: Record<string, unknown>;
    extractedCandidatesJson?: Record<string, unknown>;
    headersJson?: Array<{ name: string; value: string }>;
  },
): Promise<string> {
  const id = opts.id ?? randomUUID();
  const receivedAt =
    opts.receivedAt instanceof Date ? opts.receivedAt.toISOString() : opts.receivedAt;
  await db.query(
    `
      INSERT INTO messages (
        id, inbox_id, received_at, envelope_from, sender, subject,
        headers_json, auth_summary_json, text_body, sanitized_html,
        body_truncated, attachments_json, extracted_candidates_json, raw_size_bytes
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12::jsonb, $13::jsonb, $14)
    `,
    [
      id,
      opts.inboxId,
      receivedAt,
      opts.envelopeFrom ?? "bounce@sender.example",
      opts.sender ?? "Sender <noreply@sender.example>",
      opts.subject ?? "Test Subject",
      JSON.stringify(opts.headersJson ?? [{ name: "From", value: "noreply@sender.example" }]),
      JSON.stringify(
        opts.authSummaryJson ?? {
          available: true,
          informationalOnly: true,
          authservId: "mx.cloudflare.net",
          spf: "pass",
          dkim: "pass",
          dmarc: "pass",
        },
      ),
      opts.textBody ?? "Plain text body",
      opts.sanitizedHtml ?? "",
      opts.bodyTruncated ?? false,
      JSON.stringify(opts.attachmentsJson ?? []),
      JSON.stringify(opts.extractedCandidatesJson ?? { otps: [], links: [] }),
      opts.rawSizeBytes ?? 512,
    ],
  );
  return id;
}

function createInboxRequest(body?: string): Request {
  return new Request("http://localhost/api/inboxes", { method: "POST", body });
}

describe("inbox lifecycle service and API routes", () => {
  let db: DbClient;

  beforeEach(async () => {
    configureProcessEnv();
    setDatabaseBytesOverrideForTests(100_000_000);
    mockSessionState.user = null;
    db = createPGliteDbClient("memory");
    await runMigrations(db);
    setDbForTests(db);
  });

  afterEach(async () => {
    await db.close();
  });

  afterAll(async () => {
    setDatabaseBytesOverrideForTests(null);
    setDbForTests(null);
  });

  it("generates lowercase 26-char RFC 4648 Base32 local parts", () => {
    const generated = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const localPart = generateRandomLocalPart();
      expect(localPart).toHaveLength(26);
      expect(isValidGeneratedLocalPart(localPart)).toBe(true);
      expect(localPart).toBe(localPart.toLowerCase());
      generated.add(localPart);
    }
    expect(generated.size).toBe(20);
  });

  it("retries local-part collisions via savepoint and succeeds on the 3rd attempt", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const existingA = "aaaaaaaaaaaaaaaaaaaaaaaaaa";
    const existingB = "bbbbbbbbbbbbbbbbbbbbbbbbbb";
    const freshC = "cccccccccccccccccccccccccc";

    await createInbox(db, TEST_ENV, alice.id, { generateLocalPart: () => existingA });
    await createInbox(db, TEST_ENV, alice.id, { generateLocalPart: () => existingB });

    const sequence = [existingA, existingB, freshC];
    let index = 0;
    const created = await createInbox(db, TEST_ENV, alice.id, {
      generateLocalPart: () => {
        const value = sequence[index] ?? freshC;
        index += 1;
        return value;
      },
    });

    expect(index).toBe(3);
    expect(created.localPart).toBe(freshC);
    expect(created.address).toBe(`${freshC}@${TEST_ENV.MAIL_DOMAIN}`);
  });

  it("returns retryable 503 after 5 consecutive local-part collisions", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const collided = "dddddddddddddddddddddddddd";
    await createInbox(db, TEST_ENV, alice.id, { generateLocalPart: () => collided });

    let attempts = 0;
    await expect(
      createInbox(db, TEST_ENV, alice.id, {
        generateLocalPart: () => {
          attempts += 1;
          return collided;
        },
      }),
    ).rejects.toMatchObject({
      status: 503,
      code: "ADDRESS_ALLOCATION_FAILED",
      retryable: true,
    });

    expect(attempts).toBe(5);
    const remaining = await listUserInboxes(db, TEST_ENV, alice.id);
    expect(remaining).toHaveLength(1);
  });

  it("creates normalized custom addresses and rejects invalid or reserved names", async () => {
    const owner = await seedUser(db, { email: "owner@example.test", role: "owner" });
    const created = await createInbox(db, TEST_ENV, owner.id, { localPart: "  Netflix " });
    expect(created.localPart).toBe("netflix");
    expect(created.address).toBe(`netflix@${TEST_ENV.MAIL_DOMAIN}`);
    for (const localPart of ["github.alt", "my_site-2"]) {
      expect((await createInbox(db, TEST_ENV, owner.id, { localPart })).localPart).toBe(localPart);
    }

    for (const localPart of ["a", "a".repeat(65), ".x1", "x1-", "a..b", "my site", "a+b"]) {
      await expect(createInbox(db, TEST_ENV, owner.id, { localPart })).rejects.toMatchObject({
        status: 400,
        code: "INVALID_LOCAL_PART",
      });
    }
    for (const localPart of ["hi", "HI", "postmaster", "abuse", "mailer-daemon"]) {
      await expect(createInbox(db, TEST_ENV, owner.id, { localPart })).rejects.toMatchObject({
        status: 400,
        code: "RESERVED_LOCAL_PART",
      });
    }

    // Rejected names do not use up the hourly creation limit.
    const bucket = await db.query<{ count: number }>(
      "SELECT count FROM rate_limits WHERE scope = 'inbox_create'",
    );
    expect(bucket.rows.map((row) => Number(row.count))).toEqual([3]);
  });

  it("rejects a custom name that is active or was previously deleted", async () => {
    const owner = await seedUser(db, { email: "owner@example.test", role: "owner" });
    const taken = { status: 409, code: "ADDRESS_ALREADY_TAKEN" };
    const inbox = await createInbox(db, TEST_ENV, owner.id, { localPart: "netflix" });
    await expect(
      createInbox(db, TEST_ENV, owner.id, { localPart: "NETFLIX" }),
    ).rejects.toMatchObject(taken);

    await deleteInbox({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      actorUserId: owner.id,
      asOwner: false,
    });
    await expect(
      createInbox(db, TEST_ENV, owner.id, { localPart: "netflix" }),
    ).rejects.toMatchObject(taken);

    // The failed insert must not leave the connection in an aborted transaction.
    expect((await createInbox(db, TEST_ENV, owner.id, { localPart: "github" })).status).toBe(
      "active",
    );
  });

  it("POST /api/inboxes takes a custom name, falls back to random, and rejects bad bodies", async () => {
    mockSessionState.user = await seedUser(db, { email: "owner@example.test", role: "owner" });

    const custom = await memberInboxesPost(createInboxRequest('{"localPart":"Netflix"}'));
    expect(custom.status).toBe(201);
    expect(await custom.json()).toMatchObject({ inbox: { localPart: "netflix" } });

    for (const body of [undefined, "{}", '{"localPart":"  "}']) {
      const random = await memberInboxesPost(createInboxRequest(body));
      expect(random.status).toBe(201);
      const { inbox } = (await random.json()) as { inbox: { localPart: string } };
      expect(isValidGeneratedLocalPart(inbox.localPart)).toBe(true);
    }

    const tooLong = JSON.stringify({ localPart: "a".repeat(65) });
    for (const body of ["{", "null", "[]", '{"localPart":5}', '{"name":"x"}', tooLong]) {
      expect((await memberInboxesPost(createInboxRequest(body))).status, body).toBe(400);
    }
    const reserved = await memberInboxesPost(createInboxRequest('{"localPart":"hi"}'));
    expect(reserved.status).toBe(400);
    expect(await reserved.json()).toMatchObject({ error: { code: "RESERVED_LOCAL_PART" } });
    const duplicate = await memberInboxesPost(createInboxRequest('{"localPart":"netflix"}'));
    expect(duplicate.status).toBe(409);
  });

  it("keeps deleted address tombstones forever and never reissues them", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const tombstone = "eeeeeeeeeeeeeeeeeeeeeeeeee";
    const fresh = "ffffffffffffffffffffffffff";

    const inbox = await createInbox(db, TEST_ENV, alice.id, {
      generateLocalPart: () => tombstone,
    });
    await seedMessage(db, {
      inboxId: inbox.id,
      receivedAt: new Date("2026-12-19T12:00:00.000Z"),
      subject: "Will be deleted",
    });

    const deleted = await deleteInbox({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      actorUserId: alice.id,
      asOwner: false,
    });
    expect(deleted.deleted).toBe(true);
    expect(deleted.deletedMessageCount).toBe(1);
    expect(deleted.addressReserved).toBe(true);

    const dbRow = await db.query<{ status: string; local_part: string; deleted_at: string | null }>(
      "SELECT status, local_part, deleted_at::text FROM inboxes WHERE id = $1",
      [inbox.id],
    );
    expect(dbRow.rows[0]?.status).toBe("deleted");
    expect(dbRow.rows[0]?.local_part).toBe(tombstone);
    expect(dbRow.rows[0]?.deleted_at).not.toBeNull();

    const msgCount = await db.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM messages WHERE inbox_id = $1",
      [inbox.id],
    );
    expect(msgCount.rows[0]?.count).toBe(0);

    // Generator proposing tombstone first collides and skips to fresh address.
    const candidates = [tombstone, fresh];
    let idx = 0;
    const replacement = await createInbox(db, TEST_ENV, alice.id, {
      generateLocalPart: () => candidates[idx++] ?? fresh,
    });
    expect(idx).toBe(2);
    expect(replacement.localPart).toBe(fresh);

    // Member cannot read or delete the tombstone again.
    await expect(
      getInboxSummary({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      deleteInbox({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("enforces per-account (5) and global (50) active inbox caps and frees slots on delete", async () => {
    const baseTime = new Date("2026-12-19T10:00:00.000Z");
    const users: MockSessionUser[] = [];
    for (let i = 0; i < 11; i += 1) {
      users.push(await seedUser(db, { email: `user${i}@example.test` }));
    }

    // Fill 10 users with 5 active inboxes each (50 global active inboxes).
    const firstUserInboxes: string[] = [];
    for (let u = 0; u < 10; u += 1) {
      const user = users[u]!;
      for (let j = 0; j < 5; j += 1) {
        const created = await createInbox(db, TEST_ENV, user.id, { now: baseTime });
        if (u === 0) {
          firstUserInboxes.push(created.id);
        }
      }
    }

    // 11th user hits global 50 cap (advance clock past 1h rate limit window).
    const laterTime = new Date("2026-12-19T12:00:00.000Z");
    await expect(
      createInbox(db, TEST_ENV, users[10]!.id, { now: laterTime }),
    ).rejects.toMatchObject({
      status: 409,
      code: "GLOBAL_INBOX_CAP_REACHED",
    });

    // Delete 1 inbox from user0 -> global is now 49, user0 has 4 active.
    await deleteInbox({
      db,
      env: TEST_ENV,
      inboxId: firstUserInboxes[0]!,
      actorUserId: users[0]!.id,
      asOwner: false,
    });

    // user0 creates a 5th active inbox -> global is back to 50.
    await createInbox(db, TEST_ENV, users[0]!.id, { now: laterTime });

    // user0 now hits account cap while with a higher global cap.
    await expect(
      createInbox(db, { ...TEST_ENV, MAX_ACTIVE_INBOXES_GLOBAL: 60 }, users[0]!.id, {
        now: laterTime,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "ACCOUNT_INBOX_CAP_REACHED",
    });
  });

  it("lets the owner create 30 inboxes within one hour under default caps and rejects the 31st", async () => {
    const owner = await seedUser(db, { email: "owner@example.test", role: "owner" });
    const env: InboxEnv = {
      ...TEST_ENV,
      MAX_INBOXES_PER_ACCOUNT: DEFAULT_MAX_INBOXES_PER_ACCOUNT,
      MAX_ACTIVE_INBOXES_GLOBAL: DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL,
    };
    const now = new Date("2026-12-19T10:00:00.000Z");
    for (let i = 0; i < 30; i += 1) {
      await createInbox(db, env, owner.id, { now });
    }
    expect(await listUserInboxes(db, env, owner.id)).toHaveLength(30);

    // Next hour, so the cap is what rejects this one rather than the rate limit.
    await expect(
      createInbox(db, env, owner.id, { now: new Date("2026-12-19T11:00:00.000Z") }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("enforces 30/hr inbox_create rate limit per account and 75% DB quota pause", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const bob = await seedUser(db, { email: "bob@example.test" });
    const now = new Date("2026-12-19T14:00:00.000Z");

    for (let i = 0; i < 30; i += 1) {
      const inbox = await createInbox(db, TEST_ENV, alice.id, { now });
      // Delete immediately so active cap (5) is never reached.
      await deleteInbox({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
        now,
      });
    }

    let rateLimitErr: unknown;
    try {
      await createInbox(db, TEST_ENV, alice.id, { now });
    } catch (error) {
      rateLimitErr = error;
    }
    expect(rateLimitErr).toBeInstanceOf(AppError);
    expect(rateLimitErr).toMatchObject({ status: 429, code: "RATE_LIMITED", retryable: true });
    expect((rateLimitErr as AppError).headers?.["Retry-After"]).toBeTruthy();

    // Independent bucket for Bob succeeds.
    const bobInbox = await createInbox(db, TEST_ENV, bob.id, { now });
    expect(bobInbox.userId).toBe(bob.id);

    // At 75% DB quota, provisioning is paused with 503.
    setDatabaseBytesOverrideForTests(750_000_000);
    await expect(createInbox(db, TEST_ENV, bob.id, { now })).rejects.toMatchObject({
      status: 503,
      code: "QUOTA_PROVISIONING_PAUSED",
    });

    // At 74.9%, provisioning resumes.
    setDatabaseBytesOverrideForTests(749_000_000);
    const resumed = await createInbox(db, TEST_ENV, bob.id, { now });
    expect(resumed.status).toBe("active");
  });

  it("enforces cross-account isolation and audited owner access via API routes", async () => {
    const owner = await seedUser(db, { email: "owner@example.test", role: "owner" });
    const alice = await seedUser(db, { email: "alice@example.test", role: "member" });
    const bob = await seedUser(db, { email: "bob@example.test", role: "member" });
    const disabled = await seedUser(db, {
      email: "disabled@example.test",
      role: "member",
      status: "disabled",
    });

    // Unauthenticated requests return 401.
    expect((await memberInboxesGet()).status).toBe(401);
    expect((await ownerInboxesGet(new Request("http://localhost/api/owner/inboxes"))).status).toBe(
      401,
    );

    // Disabled user returns 403.
    mockSessionState.user = disabled;
    expect((await memberInboxesGet()).status).toBe(403);
    expect((await memberInboxesPost(createInboxRequest())).status).toBe(403);

    // Alice creates an inbox via API route and receives a message.
    mockSessionState.user = alice;
    const createRes = await memberInboxesPost(createInboxRequest());
    expect(createRes.status).toBe(201);
    const createPayload = (await createRes.json()) as { inbox: { id: string } };
    const aliceInboxId = createPayload.inbox.id;

    const secretMarker = "TOP_SECRET_BODY_CONTENT_DO_NOT_AUDIT";
    const subjectMarker = "Sensitive Subject Line";
    const msgId = await seedMessage(db, {
      inboxId: aliceInboxId,
      receivedAt: new Date("2026-12-19T12:00:00.000Z"),
      subject: subjectMarker,
      sender: "secret-sender@example.test",
      textBody: secretMarker,
      attachmentsJson: [
        {
          filename: "receipt.pdf",
          contentType: "application/pdf",
          sizeBytes: 2048,
          contentDisposition: "attachment",
          content: "SHOULD_NEVER_BE_RETURNED",
          base64: "U0hPVUxEX05FVkVSX0JFX1JFVFVSTkVE",
        },
      ],
    });

    // Bob gets 404 on every Alice inbox/message/export route and 403 on owner routes.
    mockSessionState.user = bob;
    expect(
      (
        await memberInboxGet(new Request(`http://localhost/api/inboxes/${aliceInboxId}`), {
          params: Promise.resolve({ id: aliceInboxId }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await memberInboxDelete(new Request(`http://localhost/api/inboxes/${aliceInboxId}`), {
          params: Promise.resolve({ id: aliceInboxId }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await memberMessagesGet(
          new Request(`http://localhost/api/inboxes/${aliceInboxId}/messages`),
          { params: Promise.resolve({ id: aliceInboxId }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await memberMessageGet(
          new Request(`http://localhost/api/inboxes/${aliceInboxId}/messages/${msgId}`),
          { params: Promise.resolve({ id: aliceInboxId, messageId: msgId }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await memberMessageDelete(
          new Request(`http://localhost/api/inboxes/${aliceInboxId}/messages/${msgId}`),
          { params: Promise.resolve({ id: aliceInboxId, messageId: msgId }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await memberExportGet(
          new Request(`http://localhost/api/inboxes/${aliceInboxId}/export?format=json`),
          { params: Promise.resolve({ id: aliceInboxId }) },
        )
      ).status,
    ).toBe(404);
    expect((await ownerInboxesGet(new Request("http://localhost/api/owner/inboxes"))).status).toBe(
      403,
    );
    expect(
      (
        await ownerInboxGet(new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}`), {
          params: Promise.resolve({ id: aliceInboxId }),
        })
      ).status,
    ).toBe(403);

    // Owner routes succeed and write audit events with NO bodies/subjects/secrets.
    mockSessionState.user = owner;
    const ownerListRes = await ownerInboxesGet(
      new Request("http://localhost/api/owner/inboxes?includeDeleted=true"),
    );
    expect(ownerListRes.status).toBe(200);
    const ownerListPayload = (await ownerListRes.json()) as {
      inboxes: Array<{ id: string; ownerEmail?: string; messageCount: number }>;
    };
    expect(ownerListPayload.inboxes[0]?.ownerEmail).toBe("alice@example.test");
    expect(ownerListPayload.inboxes[0]?.messageCount).toBe(1);

    expect(
      (
        await ownerInboxGet(new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}`), {
          params: Promise.resolve({ id: aliceInboxId }),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await ownerMessagesGet(
          new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}/messages`),
          { params: Promise.resolve({ id: aliceInboxId }) },
        )
      ).status,
    ).toBe(200);

    const ownerMsgRes = await ownerMessageGet(
      new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}/messages/${msgId}`),
      { params: Promise.resolve({ id: aliceInboxId, messageId: msgId }) },
    );
    expect(ownerMsgRes.status).toBe(200);
    const ownerMsgPayload = (await ownerMsgRes.json()) as {
      message: { attachments: Array<Record<string, unknown>> };
    };
    expect(ownerMsgPayload.message.attachments).toEqual([
      {
        filename: "receipt.pdf",
        contentType: "application/pdf",
        sizeBytes: 2048,
        contentDisposition: "attachment",
      },
    ]);

    const ownerExportRes = await ownerExportGet(
      new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}/export?format=json`),
      { params: Promise.resolve({ id: aliceInboxId }) },
    );
    expect(ownerExportRes.status).toBe(200);
    expect(ownerExportRes.headers.get("content-disposition")).toContain("attachment;");
    expect(ownerExportRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ownerExportRes.headers.get("cache-control")).toBe("no-store");

    expect(
      (
        await ownerMessageDelete(
          new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}/messages/${msgId}`),
          { params: Promise.resolve({ id: aliceInboxId, messageId: msgId }) },
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await ownerInboxDelete(new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}`), {
          params: Promise.resolve({ id: aliceInboxId }),
        })
      ).status,
    ).toBe(200);

    // Owner can still inspect deleted tombstones.
    const allWithDeleted = await listAllInboxesForOwner(db, TEST_ENV, owner.id, {
      includeDeleted: true,
    });
    expect(
      allWithDeleted.some((item) => item.id === aliceInboxId && item.status === "deleted"),
    ).toBe(true);

    const auditRows = await db.query<{
      action: string;
      metadata_json: Record<string, unknown>;
    }>("SELECT action, metadata_json FROM audit_events ORDER BY created_at ASC");
    const actions = auditRows.rows.map((row) => row.action);
    expect(actions).toContain("owner.inbox_list_viewed");
    expect(actions).toContain("owner.inbox_viewed");
    expect(actions).toContain("owner.message_read");
    expect(actions).toContain("owner.inbox_exported");
    expect(actions).toContain("owner.message_deleted");
    expect(actions).toContain("owner.inbox_deleted");

    const serializedAudit = JSON.stringify(auditRows.rows);
    expect(serializedAudit).not.toContain(secretMarker);
    expect(serializedAudit).not.toContain(subjectMarker);
    expect(serializedAudit).not.toContain("secret-sender@example.test");
    expect(serializedAudit).not.toContain("SHOULD_NEVER_BE_RETURNED");

    // Input validation returns 400.
    expect(
      (
        await ownerInboxGet(new Request("http://localhost/api/owner/inboxes/not-a-uuid"), {
          params: Promise.resolve({ id: "not-a-uuid" }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await ownerMessagesGet(
          new Request(
            `http://localhost/api/owner/inboxes/${aliceInboxId}/messages?cursor=bad!cursor`,
          ),
          { params: Promise.resolve({ id: aliceInboxId }) },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await ownerExportGet(
          new Request(`http://localhost/api/owner/inboxes/${aliceInboxId}/export?format=xml`),
          { params: Promise.resolve({ id: aliceInboxId }) },
        )
      ).status,
    ).toBe(400);
  });

  it("paginates 100 messages via composite keyset cursor without full bodies and warns at 90", async () => {
    expect(computeEvictionWarning(89, 100)).toBe(false);
    expect(computeEvictionWarning(90, 100)).toBe(true);
    expect(computeEvictionWarning(100, 100)).toBe(true);

    const alice = await seedUser(db, { email: "alice@example.test" });
    const inbox = await createInbox(db, TEST_ENV, alice.id);

    const baseMs = Date.parse("2026-12-19T12:00:00.000Z");
    const insertedIds: string[] = [];

    for (let i = 0; i < 89; i += 1) {
      // Introduce identical timestamps every 5 messages to test id DESC tie-breaking.
      const ts = new Date(baseMs + Math.floor(i / 5) * 1000);
      const id = await seedMessage(db, {
        inboxId: inbox.id,
        receivedAt: ts,
        subject: `Message ${i}`,
        textBody: `FULL_BODY_MARKER_${i}`,
        sanitizedHtml: `<p>HTML_MARKER_${i}</p>`,
      });
      insertedIds.push(id);
    }

    const at89 = await getInboxSummary({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      actorUserId: alice.id,
      asOwner: false,
    });
    expect(at89.messageCount).toBe(89);
    expect(at89.evictionWarning).toBe(false);

    // Add 90th message -> evictionWarning flips to true.
    insertedIds.push(
      await seedMessage(db, {
        inboxId: inbox.id,
        receivedAt: new Date(baseMs + 20_000),
        subject: "Message 89",
        textBody: "FULL_BODY_MARKER_89",
      }),
    );

    const at90 = await listUserInboxes(db, TEST_ENV, alice.id);
    expect(at90[0]?.messageCount).toBe(90);
    expect(at90[0]?.evictionWarning).toBe(true);

    // Add remaining 10 messages (including microsecond-adjacent timestamps).
    for (let i = 90; i < 100; i += 1) {
      const micro = String(i).padStart(6, "0");
      insertedIds.push(
        await seedMessage(db, {
          inboxId: inbox.id,
          receivedAt: `2026-12-19T12:01:00.${micro}Z`,
          subject: `Message ${i}`,
          textBody: `FULL_BODY_MARKER_${i}`,
        }),
      );
    }

    const collected: string[] = [];
    let cursor: string | undefined;
    let pages = 0;

    do {
      const page = await getInboxMessages({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
        cursor,
        limit: 25,
      });
      expect(page.messageCount).toBe(100);
      expect(page.evictionWarning).toBe(true);
      expect(page.messages).toHaveLength(25);
      const serializedPage = JSON.stringify(page.messages);
      expect(serializedPage).not.toContain("FULL_BODY_MARKER_");
      expect(serializedPage).not.toContain("HTML_MARKER_");
      expect(serializedPage).not.toContain('"textBody"');
      expect(serializedPage).not.toContain('"sanitizedHtml"');
      collected.push(...page.messages.map((m) => m.id));
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);

    expect(pages).toBe(4);
    expect(collected).toHaveLength(100);
    expect(new Set(collected).size).toBe(100);

    // Confirm exact ordering matches Postgres ORDER BY received_at DESC, id DESC.
    const expectedOrder = await db.query<{ id: string }>(
      "SELECT id FROM messages WHERE inbox_id = $1 ORDER BY received_at DESC, id DESC",
      [inbox.id],
    );
    expect(collected).toEqual(expectedOrder.rows.map((r) => r.id));

    // Delete one message and verify count decreases and re-delete returns 404.
    const targetId = insertedIds[0]!;
    await deleteMessage({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      messageId: targetId,
      actorUserId: alice.id,
      asOwner: false,
    });
    await expect(
      getMessageDetail({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        messageId: targetId,
        actorUserId: alice.id,
        asOwner: false,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      deleteMessage({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        messageId: targetId,
        actorUserId: alice.id,
        asOwner: false,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("serves member reads and deletes without a transaction and never across accounts", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const bob = await seedUser(db, { email: "bob@example.test" });
    const inbox = await createInbox(db, TEST_ENV, alice.id);
    const otherInbox = await createInbox(db, TEST_ENV, alice.id);
    const messageId = await seedMessage(db, {
      inboxId: inbox.id,
      receivedAt: new Date("2026-12-19T12:00:00.000Z"),
      subject: "Private subject",
    });

    const rowsSeen: unknown[] = [];
    const query = vi.fn(async (text: string, params?: unknown[]) => {
      const result = await db.query(text, params);
      rowsSeen.push(...result.rows);
      return result;
    });
    const withTransaction = vi.fn(db.withTransaction);
    const spyDb = { ...db, query, withTransaction } as unknown as DbClient;
    const as = (user: MockSessionUser, inboxId = inbox.id) => ({
      db: spyDb,
      env: TEST_ENV,
      inboxId,
      actorUserId: user.id,
      asOwner: false,
    });
    const queriesFor = async (run: () => Promise<unknown>) => {
      query.mockClear();
      await run();
      return query.mock.calls.length;
    };

    // Another account gets 404 everywhere, and its queries never even fetch the message.
    await expect(getInboxMessages(as(bob))).rejects.toMatchObject({
      status: 404,
      code: "INBOX_NOT_FOUND",
    });
    const notFound = { status: 404, code: "MESSAGE_NOT_FOUND" };
    await expect(getMessageDetail({ ...as(bob), messageId })).rejects.toMatchObject(notFound);
    await expect(deleteMessage({ ...as(bob), messageId })).rejects.toMatchObject(notFound);
    expect(JSON.stringify(rowsSeen)).not.toContain("Private subject");
    // The right account with the wrong inbox does not reach it either.
    const wrongInbox = as(alice, otherInbox.id);
    await expect(getMessageDetail({ ...wrongInbox, messageId })).rejects.toMatchObject(notFound);
    await expect(deleteMessage({ ...wrongInbox, messageId })).rejects.toMatchObject(notFound);

    expect(await queriesFor(() => getInboxMessages(as(alice)))).toBe(2);
    expect(await queriesFor(() => getMessageDetail({ ...as(alice), messageId }))).toBe(1);
    expect(await queriesFor(() => deleteMessage({ ...as(alice), messageId }))).toBe(1);
    expect(withTransaction).not.toHaveBeenCalled();

    // A deleted inbox is closed to its own account as well.
    await deleteInbox({ ...as(alice, otherInbox.id), db });
    await expect(getInboxMessages(as(alice, otherInbox.id))).rejects.toMatchObject({ status: 404 });
  });

  it("clears all messages while the inbox stays active and keeps receiving mail", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const inbox = await createInbox(db, TEST_ENV, alice.id, { localPart: "netflix" });
    const untouched = await createInbox(db, TEST_ENV, alice.id);
    const receivedAt = new Date("2026-12-19T12:00:00.000Z");
    for (const inboxId of [inbox.id, inbox.id, inbox.id, untouched.id]) {
      await seedMessage(db, { inboxId, receivedAt });
    }
    const params = { db, env: TEST_ENV, actorUserId: alice.id, asOwner: false };

    expect(await clearInboxMessages({ ...params, inboxId: inbox.id })).toEqual({
      cleared: true,
      inboxId: inbox.id,
      deletedMessageCount: 3,
    });
    const page = await getInboxMessages({ ...params, inboxId: inbox.id });
    expect(page.messages).toEqual([]);
    expect(page.inbox).toMatchObject({ status: "active", localPart: "netflix", messageCount: 0 });
    // Only the chosen inbox is cleared.
    expect((await getInboxMessages({ ...params, inboxId: untouched.id })).messageCount).toBe(1);

    // Clearing an empty inbox is not an error, and new mail still lands in it.
    expect(await clearInboxMessages({ ...params, inboxId: inbox.id })).toMatchObject({
      cleared: true,
      deletedMessageCount: 0,
    });
    await seedMessage(db, { inboxId: inbox.id, receivedAt });
    expect((await getInboxMessages({ ...params, inboxId: inbox.id })).messageCount).toBe(1);

    // A deleted inbox stays a tombstone and cannot be cleared by its account.
    await deleteInbox({ ...params, inboxId: untouched.id });
    await expect(clearInboxMessages({ ...params, inboxId: untouched.id })).rejects.toMatchObject({
      status: 404,
      code: "INBOX_NOT_FOUND",
    });
  });

  it("limits clearing to the inbox account or the audited owner route", async () => {
    const owner = await seedUser(db, { email: "owner@example.test", role: "owner" });
    const alice = await seedUser(db, { email: "alice@example.test" });
    const bob = await seedUser(db, { email: "bob@example.test" });
    const inbox = await createInbox(db, TEST_ENV, alice.id);
    const seed = () =>
      seedMessage(db, { inboxId: inbox.id, receivedAt: new Date("2026-12-19T12:00:00.000Z") });
    await seed();
    await seed();
    const request = new Request("http://localhost/", { method: "DELETE" });
    const context = (id = inbox.id) => ({ params: Promise.resolve({ id }) });
    const remaining = async () =>
      Number(
        (
          await db.query<{ count: number }>(
            "SELECT COUNT(*)::int AS count FROM messages WHERE inbox_id = $1",
            [inbox.id],
          )
        ).rows[0]?.count,
      );

    mockSessionState.user = null;
    expect((await memberMessagesClear(request, context())).status).toBe(401);
    expect((await ownerMessagesClear(request, context())).status).toBe(401);
    mockSessionState.user = bob;
    expect((await memberMessagesClear(request, context())).status).toBe(404);
    expect((await ownerMessagesClear(request, context())).status).toBe(403);
    expect(await remaining()).toBe(2);

    mockSessionState.user = owner;
    // The owner's own member route does not reach other accounts either.
    expect((await memberMessagesClear(request, context())).status).toBe(404);
    expect((await ownerMessagesClear(request, context(randomUUID()))).status).toBe(404);
    const ownerRes = await ownerMessagesClear(request, context());
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get("cache-control")).toBe("no-store");
    expect(await ownerRes.json()).toEqual({
      cleared: true,
      inboxId: inbox.id,
      deletedMessageCount: 2,
    });
    const audit = await db.query<{ target_id: string; metadata_json: Record<string, unknown> }>(
      "SELECT target_id, metadata_json FROM audit_events WHERE action = 'owner.inbox_messages_cleared'",
    );
    expect(audit.rows).toEqual([
      { target_id: inbox.id, metadata_json: { ownerUserId: alice.id, deletedMessageCount: 2 } },
    ]);

    await seed();
    mockSessionState.user = alice;
    const memberRes = await memberMessagesClear(request, context());
    expect(memberRes.status).toBe(200);
    expect(memberRes.headers.get("cache-control")).toBe("no-store");
    expect(await memberRes.json()).toMatchObject({ deletedMessageCount: 1 });
  });

  it("exports JSON and Markdown with metadata-only attachments and enforces 10/min rate limit", async () => {
    const alice = await seedUser(db, { email: "alice@example.test" });
    const inbox = await createInbox(db, TEST_ENV, alice.id);
    const now = new Date("2026-12-19T15:00:00.000Z");

    await seedMessage(db, {
      inboxId: inbox.id,
      receivedAt: new Date("2026-12-19T14:55:00.000Z"),
      subject: "Verify your account",
      textBody: "Your code is 482913\n```injected fence```",
      sanitizedHtml: "<p>Your code is 482913</p>",
      attachmentsJson: [
        {
          filename: "invoice.pdf",
          mimeType: "application/pdf",
          size: 4096,
          content: "RAW_ATTACHMENT_BYTES",
          data: "BASE64_BYTES",
        },
      ],
      extractedCandidatesJson: {
        otps: [
          {
            value: "482913",
            confidence: "high",
            contextLabel: "code is",
            heuristic: true,
          },
        ],
        links: [
          {
            url: "https://example.test/verify?token=abc",
            heuristic: true,
          },
          {
            url: "javascript:alert(1)",
            heuristic: true,
          },
        ],
      },
    });

    await seedMessage(db, {
      inboxId: inbox.id,
      receivedAt: new Date("2026-12-19T14:50:00.000Z"),
      subject: "HTML only notice",
      textBody: "",
      sanitizedHtml: "<p>Welcome aboard</p><p>Second line</p>",
    });

    const jsonExport = await exportInbox({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      actorUserId: alice.id,
      asOwner: false,
      format: "json",
      now,
    });
    expect(jsonExport.contentType).toBe("application/json; charset=utf-8");
    expect(jsonExport.filename).toMatch(/^persistent-mail-[a-z2-7]+-2026-12-19\.json$/);
    expect(jsonExport.body).not.toContain("RAW_ATTACHMENT_BYTES");
    expect(jsonExport.body).not.toContain("BASE64_BYTES");
    expect(jsonExport.body).not.toContain("javascript:alert(1)");
    const parsedJson = JSON.parse(jsonExport.body) as {
      messages: Array<{
        attachments: Array<Record<string, unknown>>;
        extractedCandidates: { links: Array<{ url: string }> };
      }>;
    };
    expect(parsedJson.messages[0]?.attachments).toEqual([
      {
        filename: "invoice.pdf",
        contentType: "application/pdf",
        sizeBytes: 4096,
        contentDisposition: null,
      },
    ]);
    expect(parsedJson.messages[0]?.extractedCandidates.links).toEqual([
      { url: "https://example.test/verify?token=abc", heuristic: true },
    ]);

    const mdExport = await exportInbox({
      db,
      env: TEST_ENV,
      inboxId: inbox.id,
      actorUserId: alice.id,
      asOwner: false,
      format: "markdown",
      now,
    });
    expect(mdExport.contentType).toBe("text/markdown; charset=utf-8");
    expect(mdExport.filename).toMatch(/^persistent-mail-[a-z2-7]+-2026-12-19\.md$/);
    expect(mdExport.body).toContain("heuristic");
    expect(mdExport.body).toContain("metadata only");
    expect(mdExport.body).toContain("invoice.pdf");
    expect(mdExport.body).toContain("````text");
    expect(mdExport.body).toContain("Welcome aboard");
    expect(mdExport.body).not.toContain("RAW_ATTACHMENT_BYTES");
    expect(mdExport.body).not.toContain("BASE64_BYTES");

    // 8 more exports succeed (total 10 in the same minute).
    for (let i = 0; i < 8; i += 1) {
      await exportInbox({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
        format: "json",
        now,
      });
    }

    // 11th export hits 429 RATE_LIMITED.
    await expect(
      exportInbox({
        db,
        env: TEST_ENV,
        inboxId: inbox.id,
        actorUserId: alice.id,
        asOwner: false,
        format: "json",
        now,
      }),
    ).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
      retryable: true,
    });
  });
});
