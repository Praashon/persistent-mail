import { randomUUID } from "node:crypto";
import { isValidGeneratedLocalPart } from "@persistent-mail/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DbClient, createPgDbClient } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { AppError } from "@/lib/http/errors";
import { MAX_DEVICES, createPairingCode, pairDevice } from "@/lib/services/devices";
import { type InboxEnv, createInbox, deleteInbox } from "@/lib/services/inboxes";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("concurrent inbox lifecycle (Postgres)", () => {
  let db: DbClient;
  const createdUserIds: string[] = [];

  const baseEnv: InboxEnv = {
    MAIL_DOMAIN: "in.example.test",
    MAX_INBOXES_PER_ACCOUNT: 5,
    MAX_ACTIVE_INBOXES_GLOBAL: 50,
    MAX_MESSAGES_PER_INBOX: 100,
    DB_QUOTA_BYTES: 1_000_000_000,
    QUOTA_PROVISIONING_STOP_PCT: 75,
    QUOTA_WRITE_PAUSE_PCT: 90,
  };

  async function seedUser(label: string): Promise<string> {
    const id = randomUUID();
    await db.query(
      `
        INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
        VALUES ($1, 'google', $2, $3, 'member', 'active')
      `,
      [id, `pg-conc-${id}`, `${label}-${id}@example.test`],
    );
    createdUserIds.push(id);
    return id;
  }

  beforeAll(async () => {
    setDatabaseBytesOverrideForTests(100_000_000);
    db = createPgDbClient(testDatabaseUrl!);
    await runMigrations(db);
  });

  afterAll(async () => {
    setDatabaseBytesOverrideForTests(null);
    if (createdUserIds.length > 0) {
      await db.query("DELETE FROM rate_limits WHERE identifier_hash = ANY($1::text[])", [
        createdUserIds,
      ]);
      await db.query("DELETE FROM inboxes WHERE user_id = ANY($1::uuid[])", [createdUserIds]);
      await db.query("DELETE FROM audit_events WHERE actor_user_id = ANY($1::uuid[])", [
        createdUserIds,
      ]);
      await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [createdUserIds]);
    }
    await db.close();
  });

  it("enforces per-account cap and unique addresses under concurrent Promise.all creation", async () => {
    const userId = await seedUser("acct-cap");
    const env: InboxEnv = {
      ...baseEnv,
      MAX_INBOXES_PER_ACCOUNT: 3,
      MAX_ACTIVE_INBOXES_GLOBAL: 100,
    };

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => createInbox(db, env, userId)),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(2);
    for (const failure of rejected) {
      expect(failure.reason).toBeInstanceOf(AppError);
      expect((failure.reason as AppError).code).toBe("ACCOUNT_INBOX_CAP_REACHED");
    }

    const addresses = fulfilled.map((r) => r.value.localPart);
    expect(new Set(addresses).size).toBe(3);
    for (const localPart of addresses) {
      expect(isValidGeneratedLocalPart(localPart)).toBe(true);
    }
  });

  it("enforces global active inbox cap under multi-user concurrent creation", async () => {
    const existingActiveResult = await db.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM inboxes WHERE status = 'active'",
    );
    const baselineActive = Number(existingActiveResult.rows[0]?.count ?? 0);
    const env: InboxEnv = {
      ...baseEnv,
      MAX_INBOXES_PER_ACCOUNT: 5,
      MAX_ACTIVE_INBOXES_GLOBAL: baselineActive + 4,
    };

    const userIds = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => seedUser(`global-${idx}`)),
    );

    const results = await Promise.allSettled(userIds.map((userId) => createInbox(db, env, userId)));

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(4);
    expect(rejected).toHaveLength(4);
    for (const failure of rejected) {
      expect(failure.reason).toBeInstanceOf(AppError);
      expect((failure.reason as AppError).code).toBe("GLOBAL_INBOX_CAP_REACHED");
    }

    const localParts = fulfilled.map((r) => r.value.localPart);
    expect(new Set(localParts).size).toBe(4);
  });

  it("enforces atomic inbox_create rate limit under concurrent requests", async () => {
    const userId = await seedUser("rl-conc");
    const env: InboxEnv = {
      ...baseEnv,
      MAX_INBOXES_PER_ACCOUNT: 40,
      MAX_ACTIVE_INBOXES_GLOBAL: 500,
    };

    const results = await Promise.allSettled(
      Array.from({ length: 33 }, () => createInbox(db, env, userId)),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(30);
    expect(rejected).toHaveLength(3);
    for (const failure of rejected) {
      expect(failure.reason).toBeInstanceOf(AppError);
      expect((failure.reason as AppError).status).toBe(429);
    }
  });

  it("never reissues deleted tombstones under concurrent creation retries", async () => {
    const userId = await seedUser("tombstone-conc");
    const env: InboxEnv = {
      ...baseEnv,
      MAX_INBOXES_PER_ACCOUNT: 10,
      MAX_ACTIVE_INBOXES_GLOBAL: 500,
    };

    const original = await createInbox(db, env, userId);
    await deleteInbox({
      db,
      env,
      inboxId: original.id,
      actorUserId: userId,
      asOwner: false,
    });

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        createInbox(db, env, userId, {
          generateLocalPart: () => original.localPart,
        }),
      ),
    );

    for (const result of results) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({
          status: 503,
          code: "ADDRESS_ALLOCATION_FAILED",
        });
      }
    }
  });

  it("pairs one device per code and never exceeds the device cap under concurrency", async () => {
    const userId = await seedUser("pair-conc");
    const env = { AUTH_SECRET: "test-auth-secret", MAIL_DOMAIN: "in.example.test" };
    const mint = async () => (await createPairingCode(db, userId)).code.replaceAll("-", "");
    const pair = (code: string) =>
      pairDevice(db, env, { code, deviceLabel: "Phone", clientIp: randomUUID() });
    const failures = (results: PromiseSettledResult<unknown>[]) =>
      results.flatMap((r) => (r.status === "rejected" ? [(r.reason as AppError).code] : []));

    const code = await mint();
    const sameCode = await Promise.allSettled(Array.from({ length: 5 }, () => pair(code)));
    expect(failures(sameCode)).toEqual(Array(4).fill("INVALID_PAIRING_CODE"));

    // One slot is left, and four different codes race for it.
    await db.query(
      `INSERT INTO device_tokens (id, user_id, token_hash, device_label)
       SELECT gen_random_uuid(), $1, md5(random()::text) || md5(random()::text), 'filler'
       FROM generate_series(1, $2::int)`,
      [userId, MAX_DEVICES - 2],
    );
    const codes = await Promise.all(Array.from({ length: 4 }, mint));
    const lastSlot = await Promise.allSettled(codes.map(pair));
    expect(failures(lastSlot)).toEqual(Array(3).fill("DEVICE_LIMIT"));
  });
});
