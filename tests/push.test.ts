import { randomUUID } from "node:crypto";
import { signWebhookRequest } from "@persistent-mail/shared";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETE as pushDelete,
  GET as pushGet,
  POST as pushPost,
} from "@/app/api/push-subscriptions/route";
import { POST as webhookPost } from "@/app/api/webhooks/email/route";
import { hashEndpoint } from "@/components/inbox/push-client";
import { setSessionProviderForTests } from "@/lib/auth/session";
import { type DbClient, createPGliteDbClient, setDbForTests } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { resetEnvForTests } from "@/lib/env";
import {
  type SendPush,
  deletePushSubscriptions,
  getPushConfig,
  notifyNewMessage,
  parsePushEndpoint,
  pushSubscriptionSchema,
  savePushSubscription,
} from "@/lib/services/push";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
const VAPID = {
  VAPID_PUBLIC_KEY: "P".repeat(87),
  VAPID_PRIVATE_KEY: "s".repeat(43),
  VAPID_SUBJECT: "https://app.example.com",
};
const CONFIG = getPushConfig(VAPID)!;
const SECRET = "test-webhook-secret";
const endpointFor = (device: string) => `https://fcm.googleapis.com/fcm/send/${device}`;
const subscriptionFor = (device: string, hideDetails = false) => ({
  endpoint: endpointFor(device),
  keys: KEYS,
  hideDetails,
});

describe("push endpoint and key validation", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-sg2p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (endpoint) => {
    expect(parsePushEndpoint(endpoint)).toBe(endpoint);
  });

  it.each([
    ["plain HTTP", "http://fcm.googleapis.com/x"],
    ["custom port", "https://fcm.googleapis.com:8443/x"],
    ["credentials", "https://user:pass@fcm.googleapis.com/x"],
    ["username only", "https://user@fcm.googleapis.com/x"],
    ["other host", "https://example.com/x"],
    ["internal address", "https://169.254.169.254/latest/meta-data"],
    ["localhost", "https://localhost/x"],
    ["allowed name as a prefix", "https://fcm.googleapis.com.evil.example/x"],
    ["allowed name in the credentials", "https://fcm.googleapis.com@evil.example/x"],
    ["suffix without a dot", "https://evilpush.apple.com/x"],
    ["bare suffix", "https://push.apple.com/x"],
    ["subdomain of an exact host", "https://a.fcm.googleapis.com/x"],
    ["other scheme", "javascript:alert(1)"],
    ["not a URL", "fcm.googleapis.com/x"],
    ["too long", `https://fcm.googleapis.com/${"a".repeat(2048)}`],
  ])("rejects %s", (_name, endpoint) => {
    expect(parsePushEndpoint(endpoint)).toBeNull();
  });

  it("stores the address exactly as it will be requested", () => {
    expect(parsePushEndpoint("https://FCM.googleapis.com\\@evil.example/x")).toBe(
      "https://fcm.googleapis.com/@evil.example/x",
    );
  });

  it("checks key characters and lengths against the database limits", () => {
    const parse = (keys: object) =>
      pushSubscriptionSchema.safeParse({ endpoint: endpointFor("a"), keys }).success;
    expect(parse(KEYS)).toBe(true);
    expect(parse({ p256dh: "B".repeat(80), auth: "a".repeat(16) })).toBe(true);
    expect(parse({ p256dh: "B".repeat(100), auth: "a".repeat(40) })).toBe(true);
    for (const p256dh of [
      "B".repeat(79),
      "B".repeat(101),
      `${"B".repeat(86)}=`,
      "B+/".repeat(29),
    ]) {
      expect(parse({ ...KEYS, p256dh }), p256dh).toBe(false);
    }
    for (const auth of ["a".repeat(15), "a".repeat(41), `${"a".repeat(21)}\n`, ""]) {
      expect(parse({ ...KEYS, auth }), auth).toBe(false);
    }
  });
});

describe("web-push library", () => {
  it("really exports what the types promise and accepts keys in the format we check for", async () => {
    const { generateRequestDetails, generateVAPIDKeys, sendNotification } =
      await import("web-push");
    expect(sendNotification).toBeTypeOf("function");
    const keys = generateVAPIDKeys();
    const config = getPushConfig({
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: VAPID.VAPID_SUBJECT,
    });
    expect(config).not.toBeNull();
    const device = generateVAPIDKeys(); // Also a P-256 key pair, as browsers create.
    const details = generateRequestDetails(
      { endpoint: endpointFor("a"), keys: { p256dh: device.publicKey, auth: KEYS.auth } },
      "private text",
      { vapidDetails: config! },
    );
    expect(details.headers.Authorization).toMatch(/^vapid t=/);
    expect(details.body.toString("latin1")).not.toContain("private text");
  });
});

describe("getPushConfig", () => {
  it("is off without keys, and only warns when they are incomplete or malformed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const none = { VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" };
    expect(getPushConfig(none)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    for (const broken of [
      { VAPID_PRIVATE_KEY: "" },
      { VAPID_PUBLIC_KEY: "short" },
      { VAPID_SUBJECT: "http://app.example.com" },
    ]) {
      expect(getPushConfig({ ...VAPID, ...broken })).toBeNull();
    }
    expect(warn.mock.calls.flat()).toEqual(
      Array.from({ length: 3 }, () => '{"event":"push_config_invalid"}'),
    );
    warn.mockRestore();
  });
});

describe("push delivery and API", () => {
  let db: DbClient;
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const inboxId = randomUUID();
  let logs: string[];

  beforeEach(async () => {
    for (const [key, value] of Object.entries({
      ...VAPID,
      DATABASE_URL: "pglite://memory",
      AUTH_SECRET: "test-auth-secret",
      AUTH_GOOGLE_ID: "test-google-id",
      AUTH_GOOGLE_SECRET: "test-google-secret",
      OWNER_EMAIL: "owner@example.com",
      MAIL_DOMAIN: "mail.example.com",
      EMAIL_WEBHOOK_SECRET: SECRET,
      CRON_SECRET: "test-cron-secret",
    })) {
      vi.stubEnv(key, value);
    }
    resetEnvForTests();
    setDatabaseBytesOverrideForTests(1_000_000);
    logs = [];
    for (const method of ["info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation(
        (...args: unknown[]) => void logs.push(String(args[0])),
      );
    }
    vi.mocked(after).mockReset();
    db = createPGliteDbClient("memory");
    await runMigrations(db);
    setDbForTests(db);
    await db.query(
      `INSERT INTO users (id, oauth_subject, email, role, status)
       VALUES ($1, 'o', 'owner@example.com', 'owner', 'active'),
              ($2, 'm', 'member@example.com', 'member', 'active')`,
      [ownerId, memberId],
    );
    await db.query(
      "INSERT INTO inboxes (id, user_id, local_part, status) VALUES ($1, $2, 'shop', 'active')",
      [inboxId, ownerId],
    );
    signIn(ownerId);
  });

  afterEach(async () => {
    setSessionProviderForTests(null);
    setDbForTests(null);
    setDatabaseBytesOverrideForTests(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetEnvForTests();
    await db.close();
  });

  function signIn(id: string | null, status: "active" | "disabled" = "active") {
    setSessionProviderForTests(async () =>
      id ? { user: { id, email: "owner@example.com", role: "owner", status } } : {},
    );
  }

  async function storeMessage(sender = "Shop <shop@example.com>", subject = "Order shipped") {
    const messageId = randomUUID();
    await db.query(
      `INSERT INTO messages (id, inbox_id, received_at, sender, subject, raw_size_bytes)
       VALUES ($1, $2, NOW(), $3, $4, 10)`,
      [messageId, inboxId, sender, subject],
    );
    return { messageId, inboxId };
  }

  const devices = async () =>
    (
      await db.query<{ endpoint: string; hide_details: boolean; user_id: string }>(
        "SELECT endpoint, hide_details, user_id FROM push_subscriptions ORDER BY endpoint",
      )
    ).rows;

  const pushError = (statusCode: number) =>
    Object.assign(new Error("secret endpoint in message"), { statusCode });

  it("sends the sender and subject, or nothing personal when details are hidden", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("open"));
    await savePushSubscription(db, ownerId, subscriptionFor("hidden", true));
    await savePushSubscription(db, memberId, subscriptionFor("someone-else"));
    const message = await storeMessage();
    const send = vi.fn<SendPush>(async () => undefined);
    await notifyNewMessage(db, CONFIG, message, send);

    const sent = Object.fromEntries(
      send.mock.calls.map(([target, payload]) => [target.endpoint, JSON.parse(payload)]),
    );
    const common = { url: `/inboxes/${inboxId}`, tag: message.messageId };
    expect(sent).toEqual({
      [endpointFor("open")]: { title: "Shop", body: "Order shipped", ...common },
      [endpointFor("hidden")]: { title: "New email", body: "", ...common },
    });
    expect(logs).toEqual(['{"event":"push_sent","sent":2,"expired":0,"failed":0}']);
  });

  it("shortens long values without splitting characters", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("a"));
    const send = vi.fn<SendPush>(async () => undefined);
    await notifyNewMessage(db, CONFIG, await storeMessage(null as never, "😀".repeat(500)), send);
    const payload = JSON.parse(send.mock.calls[0]![1]) as { title: string; body: string };
    expect(payload.title).toBe("Unknown sender");
    expect(payload.body).toBe(`${"😀".repeat(199)}…`);
  });

  it("removes only expired devices, keeps the rest, and logs nothing private", async () => {
    for (const device of ["ok", "gone", "missing", "broken"]) {
      await savePushSubscription(db, ownerId, subscriptionFor(device));
    }
    await notifyNewMessage(db, CONFIG, await storeMessage(), async ({ endpoint }) => {
      if (endpoint.endsWith("gone")) throw pushError(410);
      if (endpoint.endsWith("missing")) throw pushError(404);
      if (endpoint.endsWith("broken")) throw pushError(500);
    });
    expect((await devices()).map((d) => d.endpoint)).toEqual([
      endpointFor("broken"),
      endpointFor("ok"),
    ]);
    expect(logs).toEqual(['{"event":"push_sent","sent":1,"expired":2,"failed":1}']);
    expect(logs.join()).not.toMatch(/fcm|secret|Shop|Order/);
  });

  it("gives up on a device that never answers after 5 seconds", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("slow"));
    const message = await storeMessage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let finished = false;
    const started = new Promise<void>((resolve) => {
      void notifyNewMessage(db, CONFIG, message, () => {
        resolve();
        return new Promise(() => undefined);
      }).then(() => {
        finished = true;
      });
    });
    await started;
    await vi.advanceTimersByTimeAsync(4_999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await vi.waitFor(() => expect(finished).toBe(true));
    expect(logs).toEqual(['{"event":"push_sent","sent":0,"expired":0,"failed":1}']);
    expect(await devices()).toHaveLength(1);
  });

  it("stops after 20 pushes in 10 minutes", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("a"));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T10:00:01.000Z") });
    const message = await storeMessage();
    const send = vi.fn<SendPush>(async () => undefined);
    for (let i = 0; i < 22; i += 1) {
      await notifyNewMessage(db, CONFIG, message, send);
    }
    expect(send).toHaveBeenCalledTimes(20);
    expect(logs.at(-1)).toBe('{"event":"push_skipped","reason":"rate_limited"}');
    vi.setSystemTime(new Date("2026-12-28T10:10:01.000Z"));
    await notifyNewMessage(db, CONFIG, message, send);
    expect(send).toHaveBeenCalledTimes(21);
  });

  it("sends nothing for a disabled account, and never throws when the database fails", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("a"));
    const message = await storeMessage();
    await db.query("UPDATE users SET status = 'disabled' WHERE id = $1", [ownerId]);
    const send = vi.fn<SendPush>(async () => undefined);
    await notifyNewMessage(db, CONFIG, message, send);
    expect(send).not.toHaveBeenCalled();

    const broken = { ...db, query: async () => Promise.reject(new Error("private detail")) };
    await expect(notifyNewMessage(broken, CONFIG, message, send)).resolves.toBeUndefined();
    expect(logs).toEqual(['{"event":"push_failed"}']);
  });

  it("limits an account to 10 devices but still updates existing ones", async () => {
    for (let i = 0; i < 10; i += 1) {
      await savePushSubscription(db, ownerId, subscriptionFor(`d${i}`));
    }
    await expect(
      savePushSubscription(db, ownerId, subscriptionFor("eleventh")),
    ).rejects.toMatchObject({ status: 409, code: "PUSH_DEVICE_LIMIT" });
    await savePushSubscription(db, ownerId, subscriptionFor("d3", true));
    const saved = await devices();
    expect(saved).toHaveLength(10);
    expect(saved.filter((d) => d.hide_details).map((d) => d.endpoint)).toEqual([endpointFor("d3")]);
  });

  it("does not let one account take over or remove another account's device", async () => {
    await savePushSubscription(db, ownerId, subscriptionFor("mine"));
    await expect(
      savePushSubscription(db, memberId, subscriptionFor("mine", true)),
    ).rejects.toMatchObject({ status: 409, code: "PUSH_SUBSCRIPTION_CONFLICT" });
    expect(await deletePushSubscriptions(db, memberId, endpointFor("mine"))).toBe(0);
    expect(await deletePushSubscriptions(db, memberId)).toBe(0);
    expect(await devices()).toMatchObject([{ user_id: ownerId, hide_details: false }]);
  });

  describe("/api/push-subscriptions", () => {
    const request = (body: unknown) =>
      new Request("http://localhost/api/push-subscriptions", {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
      });

    it("registers, updates, and removes devices for the signed-in user", async () => {
      const created = await pushPost(request(subscriptionFor("a")));
      expect(created.status).toBe(200);
      expect(created.headers.get("cache-control")).toBe("no-store");
      expect((await pushPost(request(subscriptionFor("a", true)))).status).toBe(200);
      await pushPost(request(subscriptionFor("b")));
      expect(await devices()).toMatchObject([{ hide_details: true }, { hide_details: false }]);

      const one = await pushDelete(request({ endpoint: endpointFor("a") }));
      expect(await one.json()).toEqual({ removed: 1 });
      expect(await (await pushDelete(request({ all: true }))).json()).toEqual({ removed: 1 });
      expect(await devices()).toEqual([]);
    });

    it("lists devices by a hash the browser can match, never by address", async () => {
      await savePushSubscription(db, ownerId, subscriptionFor("a", true));
      await savePushSubscription(db, memberId, subscriptionFor("not-mine"));
      const response = await pushGet();
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({
        devices: [{ id: await hashEndpoint(endpointFor("a")), hideDetails: true }],
      });
      expect(text).not.toMatch(/fcm|BBBB/);
    });

    it("requires an active session", async () => {
      signIn(null);
      expect((await pushGet()).status).toBe(401);
      expect((await pushPost(request(subscriptionFor("a")))).status).toBe(401);
      expect((await pushDelete(request({ all: true }))).status).toBe(401);
      signIn(ownerId, "disabled");
      expect((await pushPost(request(subscriptionFor("a")))).status).toBe(403);
      expect(await devices()).toEqual([]);
    });

    it("answers 400 to invalid bodies without storing anything", async () => {
      const valid = subscriptionFor("a");
      for (const body of [
        "{",
        {},
        { ...valid, endpoint: "https://evil.example/x" },
        { ...valid, endpoint: "https://fcm.googleapis.com:8443/x" },
        { ...valid, keys: { ...KEYS, p256dh: "short" } },
        { ...valid, keys: { ...KEYS, auth: "not base64url!!!!" } },
        { ...valid, hideDetails: "yes" },
        { ...valid, userId: memberId },
      ]) {
        expect((await pushPost(request(body))).status, JSON.stringify(body)).toBe(400);
      }
      for (const body of [{}, { all: false }, { endpoint: "https://evil.example/x" }]) {
        expect((await pushDelete(request(body))).status, JSON.stringify(body)).toBe(400);
      }
      expect(await devices()).toEqual([]);
    });

    it("answers 503 when push is not set up, but still allows removal", async () => {
      await savePushSubscription(db, ownerId, subscriptionFor("a"));
      vi.stubEnv("VAPID_PRIVATE_KEY", "");
      resetEnvForTests();
      expect((await pushPost(request(subscriptionFor("b")))).status).toBe(503);
      expect(await (await pushDelete(request({ all: true }))).json()).toEqual({ removed: 1 });
    });
  });

  describe("email webhook", () => {
    async function deliver(): Promise<Response> {
      const bodyBytes = new TextEncoder().encode(
        "From: Shop <shop@example.com>\r\nSubject: Order shipped\r\n\r\nHello",
      );
      const signed = await signWebhookRequest({
        secret: SECRET,
        timestamp: String(Math.floor(Date.now() / 1000)),
        nonce: randomUUID(),
        envelopeFrom: "shop@example.com",
        envelopeTo: "shop@mail.example.com",
        bodyBytes,
      });
      return webhookPost(
        new Request("http://localhost/api/webhooks/email", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", ...signed.headers },
          body: bodyBytes,
        }),
      );
    }
    const stored = async () =>
      Number(
        (await db.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM messages")).rows[0]
          ?.count,
      );

    it("answers before any push work starts", async () => {
      await savePushSubscription(db, ownerId, subscriptionFor("a"));
      const response = await deliver();
      expect(response.status).toBe(201);
      expect(await stored()).toBe(1);
      expect(after).toHaveBeenCalledTimes(1);
      // The callback was only handed over: nothing has been sent or counted yet.
      expect((await db.query("SELECT 1 FROM rate_limits")).rows).toEqual([]);
      expect(logs).toEqual([]);
    });

    it("still stores and accepts the message when the push cannot be scheduled", async () => {
      vi.mocked(after).mockImplementation(() => {
        throw new Error("`after` was called outside a request scope.");
      });
      expect((await deliver()).status).toBe(201);
      expect(await stored()).toBe(1);
      expect(logs).toEqual(['{"event":"push_not_scheduled"}']);
    });

    it("still accepts mail with no keys or broken keys, and schedules nothing", async () => {
      vi.stubEnv("VAPID_PRIVATE_KEY", "typo");
      resetEnvForTests();
      expect((await deliver()).status).toBe(201);
      for (const key of Object.keys(VAPID)) {
        vi.stubEnv(key, "");
      }
      resetEnvForTests();
      expect((await deliver()).status).toBe(201);
      expect(await stored()).toBe(2);
      expect(after).not.toHaveBeenCalled();
      expect(logs).toEqual(['{"event":"push_config_invalid"}']);
    });

    it("schedules nothing for a rejected message", async () => {
      await db.query("UPDATE inboxes SET status = 'deleted', deleted_at = NOW()");
      expect((await deliver()).status).toBe(404);
      expect(after).not.toHaveBeenCalled();
    });
  });
});
