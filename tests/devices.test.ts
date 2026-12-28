import { createHash, randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as revokeById } from "@/app/api/devices/[id]/route";
import { PUT as putPush } from "@/app/api/devices/current/push/route";
import { DELETE as revokeCurrent } from "@/app/api/devices/current/route";
import { POST as pairPost } from "@/app/api/devices/pair/route";
import { POST as mintPost } from "@/app/api/devices/pairing-codes/route";
import { GET as devicesGet } from "@/app/api/devices/route";
import { GET as inboxesGet } from "@/app/api/inboxes/route";
import { GET as ownerAuditGet } from "@/app/api/owner/audit/route";
import { GET as ownerInboxesGet } from "@/app/api/owner/inboxes/route";
import { GET as ownerOverviewGet } from "@/app/api/owner/overview/route";
import { DELETE as webPushDelete, GET as webPushGet } from "@/app/api/push-subscriptions/route";
import { auth } from "@/auth";
import { formatCountdown, pairingPayload } from "@/components/inbox/pairing";
import { type DbClient, createPGliteDbClient, setDbForTests } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { resetEnvForTests } from "@/lib/env";
import { runHousekeeping } from "@/lib/services/housekeeping";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

const CODE_FORMAT = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const TOKEN_FORMAT = /^pm_dev_[A-Za-z0-9_-]{43}$/;
const UNKNOWN_CODE = "0000-0000-0000-0000";
const FCM_TOKEN = "fcm-registration-token:abc_123";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

let db: DbClient;
let logs: string[];
const ownerId = randomUUID();
const otherId = randomUUID();

/** What the browser or phone sends with the next requests. */
function sendAs({ cookieUser, authorization }: { cookieUser?: string; authorization?: string }) {
  vi.mocked(headers).mockResolvedValue(
    new Headers(authorization ? { authorization } : {}) as never,
  );
  vi.mocked(auth as unknown as () => Promise<unknown>).mockResolvedValue(
    cookieUser ? { user: { id: cookieUser } } : null,
  );
}
const asBrowser = (id = ownerId) => sendAs({ cookieUser: id });
const asDevice = (token: string) => sendAs({ authorization: `Bearer ${token}` });

const jsonRequest = (method: string, body: unknown, ip = "203.0.113.7") =>
  new Request("http://localhost/api/devices", {
    method,
    headers: { "x-vercel-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const pair = (code: string, deviceLabel = "Pixel", ip?: string) =>
  pairPost(jsonRequest("POST", { code, deviceLabel }, ip));
const revoke = (id: string) =>
  revokeById(new Request("http://localhost/api/devices/x", { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}
async function mint(userId = ownerId): Promise<string> {
  asBrowser(userId);
  const response = await mintPost();
  expect(response.status).toBe(201);
  return ((await response.json()) as { code: string }).code;
}
async function pairPhone(label = "Pixel", userId = ownerId) {
  const response = await pair(await mint(userId), label, randomUUID());
  expect(response.status).toBe(201);
  return (await response.json()) as { deviceId: string; token: string };
}
const deviceRow = async (id: string) =>
  (await db.query("SELECT * FROM device_tokens WHERE id = $1", [id])).rows[0];
const auditRows = async () =>
  (
    await db.query<{ action: string; target_id: string; actor_user_id: string }>(
      "SELECT action, target_id, actor_user_id FROM audit_events ORDER BY action",
    )
  ).rows;

beforeEach(async () => {
  for (const [key, value] of Object.entries({
    DATABASE_URL: "pglite://memory",
    AUTH_SECRET: "test-auth-secret",
    AUTH_GOOGLE_ID: "test-google-id",
    AUTH_GOOGLE_SECRET: "test-google-secret",
    OWNER_EMAIL: "owner@example.com",
    MAIL_DOMAIN: "mail.example.com",
    EMAIL_WEBHOOK_SECRET: "test-webhook-secret",
    CRON_SECRET: "test-cron-secret",
  })) {
    vi.stubEnv(key, value);
  }
  resetEnvForTests();
  setDatabaseBytesOverrideForTests(1_000_000);
  // Keeps every request of a test inside one rate-limit window. The database uses its own clock.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T10:00:01.000Z") });
  logs = [];
  for (const method of ["info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(
      (...args: unknown[]) => void logs.push(String(args[0])),
    );
  }
  db = createPGliteDbClient("memory");
  await runMigrations(db);
  setDbForTests(db);
  await db.query(
    `INSERT INTO users (id, oauth_subject, email, role, status)
     VALUES ($1, 'o', 'owner@example.com', 'owner', 'active'),
            ($2, 'm', 'member@example.com', 'member', 'active')`,
    [ownerId, otherId],
  );
  sendAs({});
});

afterEach(async () => {
  setDbForTests(null);
  setDatabaseBytesOverrideForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetEnvForTests();
  await db.close();
});

describe("pairing a device", () => {
  it("mints a formatted code that expires in five minutes and stores only its hash", async () => {
    asBrowser();
    const response = await mintPost();
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { code, expiresAt } = (await response.json()) as { code: string; expiresAt: string };
    expect(code).toMatch(CODE_FORMAT);

    const { rows } = await db.query<Record<string, unknown> & { lifetime: number }>(
      `SELECT *, EXTRACT(EPOCH FROM expires_at - created_at)::int AS lifetime
       FROM device_pairing_codes`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: ownerId,
      code_hash: sha256(code.replaceAll("-", "")),
      consumed_at: null,
      lifetime: 300,
    });
    expect(new Date(rows[0]!.expires_at as string).toISOString()).toBe(expiresAt);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(JSON.stringify(rows)).not.toContain(code.replaceAll("-", ""));
  });

  it("exchanges a code for a token that is stored only as a hash", async () => {
    const code = await mint();
    sendAs({});
    const response = await pair(` ${code.toLowerCase().replaceAll("-", " ")} `, "  Pixel 9  ");
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { deviceId: string; token: string };
    expect(body).toEqual({
      deviceId: expect.any(String),
      token: expect.stringMatching(TOKEN_FORMAT),
      email: "owner@example.com",
      mailDomain: "mail.example.com",
    });
    expect(await deviceRow(body.deviceId)).toMatchObject({
      user_id: ownerId,
      token_hash: sha256(body.token),
      device_label: "Pixel 9",
      fcm_token: null,
      hide_details: false,
      revoked_at: null,
    });

    expect(await auditRows()).toEqual([
      { action: "device_paired", target_id: body.deviceId, actor_user_id: ownerId },
    ]);
    const stored = JSON.stringify([
      (await db.query("SELECT * FROM device_tokens")).rows,
      (await db.query("SELECT * FROM device_pairing_codes")).rows,
      (await db.query("SELECT * FROM audit_events")).rows,
      (await db.query("SELECT * FROM rate_limits")).rows,
    ]);
    for (const secret of [body.token, code, code.replaceAll("-", ""), "203.0.113.7"]) {
      expect(stored).not.toContain(secret);
    }
    expect(logs).toEqual([]);
  });

  it("accepts a code only once", async () => {
    const code = await mint();
    expect((await pair(code)).status).toBe(201);
    const again = await pair(code);
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe("INVALID_PAIRING_CODE");
    expect((await db.query("SELECT 1 FROM device_tokens")).rows).toHaveLength(1);
  });

  it("lets only one of two simultaneous attempts use a code", async () => {
    const code = await mint();
    const statuses = (await Promise.all([pair(code), pair(code)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([201, 400]);
  });

  it("rejects expired and unknown codes with the same answer", async () => {
    const code = await mint();
    await db.query("UPDATE device_pairing_codes SET expires_at = NOW() - INTERVAL '1 second'");
    const expired = await pair(code);
    const unknown = await pair(UNKNOWN_CODE);
    expect([expired.status, unknown.status]).toEqual([400, 400]);
    expect(await expired.json()).toEqual(await unknown.json());
    expect((await db.query("SELECT 1 FROM device_tokens")).rows).toEqual([]);
  });

  it("does not pair a disabled account", async () => {
    const code = await mint();
    await db.query("UPDATE users SET status = 'disabled' WHERE id = $1", [ownerId]);
    const response = await pair(code);
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe("ACCOUNT_DISABLED");
    expect((await db.query("SELECT 1 FROM device_tokens")).rows).toEqual([]);
  });

  it("allows 10 attempts an hour from one address, then blocks even a correct code", async () => {
    const code = await mint();
    for (let i = 0; i < 10; i += 1) {
      expect((await pair(UNKNOWN_CODE)).status).toBe(400);
    }
    const blocked = await pair(code);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await pair(code, "Pixel", "198.51.100.4")).status).toBe(201);
  });

  it("allows 10 new codes an hour per account", async () => {
    for (let i = 0; i < 10; i += 1) {
      await mint();
    }
    const blocked = await mintPost();
    expect(blocked.status).toBe(429);
    expect(await errorCode(blocked)).toBe("RATE_LIMITED");
    expect((await db.query("SELECT 1 FROM device_pairing_codes")).rows).toHaveLength(10);
  });

  it("stops at 10 active devices without using up the code", async () => {
    const devices = [];
    for (let i = 0; i < 10; i += 1) {
      const id = randomUUID();
      devices.push(id);
      await db.query(
        "INSERT INTO device_tokens (id, user_id, token_hash, device_label) VALUES ($1, $2, $3, 'd')",
        [id, ownerId, sha256(id)],
      );
    }
    const code = await mint();
    const full = await pair(code);
    expect(full.status).toBe(409);
    expect(await errorCode(full)).toBe("DEVICE_LIMIT");

    expect((await revoke(devices[0]!)).status).toBe(200);
    expect((await pair(code)).status).toBe(201);
  });

  it("answers 400 to malformed bodies without counting an attempt", async () => {
    for (const body of [
      "{",
      {},
      { code: UNKNOWN_CODE },
      { code: "ABC", deviceLabel: "Pixel" },
      { code: "UUUU-UUUU-UUUU-UUUU", deviceLabel: "Pixel" },
      { code: UNKNOWN_CODE, deviceLabel: "   " },
      { code: UNKNOWN_CODE, deviceLabel: "x".repeat(65) },
      { code: UNKNOWN_CODE, deviceLabel: "nul\u0000" },
      { code: UNKNOWN_CODE, deviceLabel: "Pixel", userId: ownerId },
    ]) {
      expect((await pairPost(jsonRequest("POST", body))).status, JSON.stringify(body)).toBe(400);
    }
    expect((await db.query("SELECT 1 FROM rate_limits")).rows).toEqual([]);
  });
});

describe("device token access", () => {
  it("opens the inbox routes and records when it was last used, at most every 5 minutes", async () => {
    const { deviceId, token } = await pairPhone();
    asDevice(token);
    expect((await inboxesGet()).status).toBe(200);
    expect((await deviceRow(deviceId))?.last_used_at).not.toBeNull();

    for (const [age, changes] of [
      ["4 minutes", false],
      ["6 minutes", true],
    ] as const) {
      await db.query(
        `UPDATE device_tokens SET last_used_at = NOW() - INTERVAL '${age}' WHERE id = $1`,
        [deviceId],
      );
      const before = String((await deviceRow(deviceId))?.last_used_at);
      await inboxesGet();
      expect(String((await deviceRow(deviceId))?.last_used_at) !== before, age).toBe(changes);
    }
  });

  it("still works when recording the last use fails", async () => {
    const { token } = await pairPhone();
    asDevice(token);
    setDbForTests({
      ...db,
      query: (text, params) =>
        /UPDATE device_tokens/.test(text)
          ? Promise.reject(new Error("read-only"))
          : db.query(text, params),
    });
    expect((await inboxesGet()).status).toBe(200);
  });

  it("answers 401 once revoked", async () => {
    const { deviceId, token } = await pairPhone();
    asBrowser();
    expect((await revoke(deviceId)).status).toBe(200);
    asDevice(token);
    expect((await inboxesGet()).status).toBe(401);
  });

  it("answers 403 for a disabled account", async () => {
    const { token } = await pairPhone();
    await db.query("UPDATE users SET status = 'disabled' WHERE id = $1", [ownerId]);
    asDevice(token);
    expect((await inboxesGet()).status).toBe(403);
  });

  it.each([
    `Bearer pm_dev_${"A".repeat(43)}`,
    "Bearer pm_dev_",
    "bearer pm_dev_short",
    "Bearer something-else",
  ])("does not fall back to the cookie for %s", async (authorization) => {
    sendAs({ cookieUser: ownerId, authorization });
    expect((await inboxesGet()).status).toBe(401);
    expect(auth).not.toHaveBeenCalled();
  });

  it("keeps using the cookie when there is no bearer header", async () => {
    asBrowser();
    expect((await inboxesGet()).status).toBe(200);
  });

  it("is refused by owner routes, device management, and browser push", async () => {
    const { deviceId, token } = await pairPhone();
    const url = "http://localhost/api/owner/audit";
    const calls: Record<string, () => Promise<Response>> = {
      ownerAudit: () => ownerAuditGet(new Request(url)),
      ownerInboxes: () => (ownerInboxesGet as (r: Request) => Promise<Response>)(new Request(url)),
      ownerOverview: () => ownerOverviewGet(),
      mint: () => mintPost(),
      list: () => devicesGet(),
      revoke: () => revoke(deviceId),
      webPushList: () => webPushGet(),
      webPushRemove: () => webPushDelete(jsonRequest("DELETE", { all: true })),
    };
    asBrowser();
    expect((await calls.ownerOverview!()).status).toBe(200);
    asDevice(token);
    for (const [name, call] of Object.entries(calls)) {
      const response = await call();
      expect(response.status, name).toBe(403);
      expect(await errorCode(response), name).toBe("FORBIDDEN");
    }
    expect((await deviceRow(deviceId))?.revoked_at).toBeNull();
  });
});

describe("managing devices", () => {
  it("lists only this account's active devices, without secrets", async () => {
    const phone = await pairPhone("Phone");
    const old = await pairPhone("Old phone");
    await pairPhone("Not mine", otherId);
    asDevice(phone.token);
    await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN, hideDetails: true }));
    asBrowser();
    await revoke(old.deviceId);

    const response = await devicesGet();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      devices: [
        {
          id: phone.deviceId,
          deviceLabel: "Phone",
          hasPush: true,
          hideDetails: true,
          lastUsedAt: expect.any(String),
          createdAt: expect.any(String),
        },
      ],
    });
    expect(text).not.toContain(FCM_TOKEN);
    expect(text).not.toContain(sha256(phone.token));
  });

  it("revokes a device once, clears its push address, and audits it", async () => {
    const { deviceId, token } = await pairPhone();
    asDevice(token);
    await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN }));
    asBrowser(otherId);
    expect((await revoke(deviceId)).status).toBe(404);
    asBrowser();
    expect((await revoke("not-a-uuid")).status).toBe(400);
    expect((await revoke(deviceId)).status).toBe(200);
    expect(await deviceRow(deviceId)).toMatchObject({
      fcm_token: null,
      revoked_at: expect.anything(),
    });
    expect((await revoke(deviceId)).status).toBe(404);
    expect((await auditRows()).map((row) => row.action)).toEqual([
      "device_paired",
      "device_revoked",
    ]);
  });

  it("lets a device revoke only itself", async () => {
    const mine = await pairPhone("Mine");
    const sibling = await pairPhone("Sibling");
    asDevice(mine.token);
    await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN }));
    expect((await revokeCurrent()).status).toBe(200);
    expect(await deviceRow(mine.deviceId)).toMatchObject({
      fcm_token: null,
      revoked_at: expect.anything(),
    });
    expect((await deviceRow(sibling.deviceId))?.revoked_at).toBeNull();
    expect((await inboxesGet()).status).toBe(401);
    expect((await auditRows()).at(-1)).toEqual({
      action: "device_revoked",
      target_id: mine.deviceId,
      actor_user_id: ownerId,
    });
  });

  it("changes push settings on the calling device only", async () => {
    const mine = await pairPhone("Mine");
    const sibling = await pairPhone("Sibling");
    asDevice(mine.token);
    const on = await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN, hideDetails: true }));
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ hasPush: true, hideDetails: true });
    // Leaving hideDetails out keeps the stored choice.
    expect(await (await putPush(jsonRequest("PUT", { fcmToken: null }))).json()).toEqual({
      hasPush: false,
      hideDetails: true,
    });
    expect(await deviceRow(sibling.deviceId)).toMatchObject({
      fcm_token: null,
      hide_details: false,
    });
  });

  it("moves a push address to the newest pairing so a phone is not notified twice", async () => {
    const before = await pairPhone("Before reinstall");
    asDevice(before.token);
    await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN }));
    const current = await pairPhone("After reinstall");
    asDevice(current.token);
    await putPush(jsonRequest("PUT", { fcmToken: FCM_TOKEN }));
    expect((await deviceRow(before.deviceId))?.fcm_token).toBeNull();
    expect((await deviceRow(current.deviceId))?.fcm_token).toBe(FCM_TOKEN);
  });

  it("validates push settings and limits changes to 30 an hour", async () => {
    const { token } = await pairPhone();
    asDevice(token);
    for (const body of [
      "{",
      {},
      { fcmToken: "short" },
      { fcmToken: "x".repeat(513) },
      { fcmToken: "has a space in the middle" },
      { fcmToken: FCM_TOKEN, hideDetails: "yes" },
      { fcmToken: FCM_TOKEN, extra: 1 },
    ]) {
      expect((await putPush(jsonRequest("PUT", body))).status, JSON.stringify(body)).toBe(400);
    }
    for (let i = 0; i < 30; i += 1) {
      expect((await putPush(jsonRequest("PUT", { fcmToken: null }))).status).toBe(200);
    }
    expect((await putPush(jsonRequest("PUT", { fcmToken: null }))).status).toBe(429);
  });

  it("refuses browsers on device-only routes and signed-out callers everywhere", async () => {
    asBrowser();
    expect((await revokeCurrent()).status).toBe(403);
    expect((await putPush(jsonRequest("PUT", { fcmToken: null }))).status).toBe(403);
    sendAs({});
    for (const response of [
      await mintPost(),
      await devicesGet(),
      await revoke(randomUUID()),
      await revokeCurrent(),
      await putPush(jsonRequest("PUT", { fcmToken: null })),
    ]) {
      expect(response.status).toBe(401);
    }
  });
});

describe("housekeeping for devices", () => {
  it("removes day-old finished codes and tokens revoked over 30 days ago", async () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
    const codes: [string, string, string | null][] = [
      ["expired long ago", ago(25), null],
      ["used long ago", ago(25), ago(25)],
      ["expired recently", ago(23), null],
      ["still valid", ago(-0.05), null],
    ];
    for (const [name, expiresAt, consumedAt] of codes) {
      await db.query(
        `INSERT INTO device_pairing_codes (id, user_id, code_hash, expires_at, consumed_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), ownerId, sha256(name), expiresAt, consumedAt],
      );
    }
    for (const [label, revokedAt] of [
      ["revoked 31 days ago", ago(31 * 24)],
      ["revoked 29 days ago", ago(29 * 24)],
      ["active", null],
    ]) {
      await db.query(
        `INSERT INTO device_tokens (id, user_id, token_hash, device_label, revoked_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), ownerId, sha256(label!), label, revokedAt],
      );
    }

    const { deleted } = await runHousekeeping(db, now);
    expect(deleted).toMatchObject({ devicePairingCodes: 2, deviceTokens: 1 });
    const labels = await db.query<{ device_label: string }>(
      "SELECT device_label FROM device_tokens ORDER BY device_label",
    );
    expect(labels.rows.map((row) => row.device_label)).toEqual(["active", "revoked 29 days ago"]);
    const kept = await db.query<{ code_hash: string }>(
      "SELECT code_hash FROM device_pairing_codes",
    );
    expect(kept.rows.map((row) => row.code_hash).sort()).toEqual(
      [sha256("expired recently"), sha256("still valid")].sort(),
    );
  });
});

describe("pairing dialog helpers", () => {
  it("builds the QR payload the phone reads", () => {
    expect(pairingPayload("https://app.example.com", "ABCD-EFGH-JKMN-PQRS")).toBe(
      '{"v":1,"baseUrl":"https://app.example.com","code":"ABCD-EFGH-JKMN-PQRS"}',
    );
  });

  it("formats the countdown", () => {
    expect([300, 61, 9, 0].map(formatCountdown)).toEqual(["5:00", "1:01", "0:09", "0:00"]);
  });
});
