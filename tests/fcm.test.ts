import { generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { signWebhookRequest } from "@persistent-mail/shared";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendNotification } from "web-push";
import { POST as webhookPost } from "@/app/api/webhooks/email/route";
import { type DbClient, createPGliteDbClient, setDbForTests } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { resetEnvForTests } from "@/lib/env";
import { getFcmConfig, notifyFcmDevices } from "@/lib/services/fcm";
import { savePushSubscription } from "@/lib/services/push";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("web-push", () => ({ sendNotification: vi.fn(async () => undefined) }));

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const SECRET = "test-webhook-secret";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://fcm.googleapis.com/v1/projects/demo-project/messages:send";
const VAPID = {
  VAPID_PUBLIC_KEY: "P".repeat(87),
  VAPID_PRIVATE_KEY: "s".repeat(43),
  VAPID_SUBJECT: "https://app.example.com",
};
let account = 0;
/** Access tokens are cached per service account, so every test gets its own. */
const fcmEnv = () => ({
  FCM_PROJECT_ID: "demo-project",
  FCM_CLIENT_EMAIL: `sender-${(account += 1)}@demo-project.iam.gserviceaccount.com`,
  FCM_PRIVATE_KEY: PEM,
});
const fcmToken = (name: string) => `fcm-token-for-device-${name}`;

let db: DbClient;
let logs: string[];
const ownerId = randomUUID();
const inboxId = randomUUID();

interface SentMessage {
  token: string;
  data: Record<string, string>;
}

/** Stands in for Google. `answer` decides what each device's send returns. */
function mockGoogle(
  answer: (token: string, init: RequestInit) => Response | Promise<Response> = () =>
    Response.json({ name: "projects/demo-project/messages/1" }),
) {
  const google = {
    logins: [] as URLSearchParams[],
    sent: [] as SentMessage[],
    auth: [] as string[],
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === TOKEN_URL) {
      google.logins.push(new URLSearchParams(String(init.body)));
      return Response.json({
        access_token: `access-${google.logins.length}`,
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    expect(url).toBe(SEND_URL);
    const { message } = JSON.parse(String(init.body)) as { message: SentMessage };
    google.sent.push(message);
    google.auth.push(new Headers(init.headers).get("authorization") ?? "");
    return answer(message.token, init);
  });
  return google;
}

async function addDevice(name: string, { hideDetails = false, revoked = false } = {}) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO device_tokens
       (id, user_id, token_hash, device_label, fcm_token, hide_details, revoked_at)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::boolean THEN NOW() END)`,
    [
      id,
      ownerId,
      id.replaceAll("-", "").padEnd(64, "0"),
      name,
      fcmToken(name),
      hideDetails,
      revoked,
    ],
  );
  return id;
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
const pushNames = async () =>
  (
    await db.query<{ device_label: string }>(
      "SELECT device_label FROM device_tokens WHERE fcm_token IS NOT NULL ORDER BY device_label",
    )
  ).rows.map((row) => row.device_label);

beforeEach(async () => {
  for (const [key, value] of Object.entries({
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
  vi.mocked(sendNotification).mockClear();
  db = createPGliteDbClient("memory");
  await runMigrations(db);
  setDbForTests(db);
  await db.query(
    `INSERT INTO users (id, oauth_subject, email, role, status)
     VALUES ($1, 'o', 'owner@example.com', 'owner', 'active')`,
    [ownerId],
  );
  await db.query("INSERT INTO inboxes (id, user_id, local_part) VALUES ($1, $2, 'shop')", [
    inboxId,
    ownerId,
  ]);
});

afterEach(async () => {
  setDbForTests(null);
  setDatabaseBytesOverrideForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetEnvForTests();
  await db.close();
});

describe("FCM configuration", () => {
  it("is off without keys and says nothing", () => {
    expect(
      getFcmConfig({ FCM_PROJECT_ID: "", FCM_CLIENT_EMAIL: "", FCM_PRIVATE_KEY: "" }),
    ).toBeNull();
    expect(logs).toEqual([]);
  });

  it("accepts a key with real or escaped line breaks", () => {
    const env = fcmEnv();
    for (const FCM_PRIVATE_KEY of [PEM, PEM.replaceAll("\n", "\\n")]) {
      expect(getFcmConfig({ ...env, FCM_PRIVATE_KEY })).toMatchObject({
        projectId: "demo-project",
        clientEmail: env.FCM_CLIENT_EMAIL,
      });
    }
  });

  it.each([
    { FCM_PROJECT_ID: "" },
    { FCM_PROJECT_ID: "../other" },
    { FCM_CLIENT_EMAIL: "not-an-email" },
    { FCM_PRIVATE_KEY: "" },
    { FCM_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----" },
    {
      FCM_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey.export({
        type: "pkcs8",
        format: "pem",
      }) as string,
    },
  ])("turns off and logs no detail for mistake %#", (mistake) => {
    expect(getFcmConfig({ ...fcmEnv(), ...mistake })).toBeNull();
    expect(logs).toEqual(['{"event":"fcm_config_invalid"}']);
  });
});

describe("notifyFcmDevices", () => {
  it("sends high-priority data messages and hides details when asked", async () => {
    await addDevice("open");
    await addDevice("hidden", { hideDetails: true });
    await addDevice("revoked", { revoked: true });
    const google = mockGoogle();
    const message = await storeMessage();
    await notifyFcmDevices(db, getFcmConfig(fcmEnv())!, message);

    const byToken = Object.fromEntries(google.sent.map((sent) => [sent.token, sent]));
    expect(byToken).toEqual({
      [fcmToken("open")]: {
        token: fcmToken("open"),
        android: { priority: "HIGH" },
        data: { ...message, title: "Shop", body: "Order shipped" },
      },
      [fcmToken("hidden")]: {
        token: fcmToken("hidden"),
        android: { priority: "HIGH" },
        data: { ...message, title: "New email", body: "" },
      },
    });
    expect(google.auth).toEqual(["Bearer access-1", "Bearer access-1"]);
    expect(logs).toEqual(['{"event":"fcm_sent","sent":2,"expired":0,"failed":0}']);
  });

  it("signs in with a verifiable RS256 token for the messaging scope only", async () => {
    await addDevice("a");
    const google = mockGoogle();
    const env = fcmEnv();
    await notifyFcmDevices(db, getFcmConfig(env)!, await storeMessage());

    const login = google.logins[0]!;
    expect(login.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [header, claims, signature] = login.get("assertion")!.split(".") as [
      string,
      string,
      string,
    ];
    const decode = (part: string) =>
      JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>;
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    const { iat, exp, ...rest } = decode(claims) as { iat: number; exp: number };
    expect(rest).toEqual({
      iss: env.FCM_CLIENT_EMAIL,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: TOKEN_URL,
    });
    expect(exp - iat).toBe(3600);
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${claims}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("reuses the access token until 5 minutes before it expires", async () => {
    await addDevice("a");
    const google = mockGoogle();
    const config = getFcmConfig(fcmEnv())!;
    const message = await storeMessage();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T10:00:00.000Z") });
    for (const [time, logins] of [
      ["10:00:00", 1],
      ["10:54:59", 1],
      ["10:55:01", 2],
    ] as const) {
      vi.setSystemTime(new Date(`2026-12-28T${time}.000Z`));
      await notifyFcmDevices(db, config, message);
      expect(google.logins, time).toHaveLength(logins);
    }
  });

  it.each([undefined, "soon", 0])("caches for an hour when expires_in is %s", async (expiresIn) => {
    await addDevice("a");
    let logins = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === TOKEN_URL) {
        logins += 1;
        return Response.json({ access_token: "access", expires_in: expiresIn });
      }
      return Response.json({ name: "x" });
    });
    const config = getFcmConfig(fcmEnv())!;
    const message = await storeMessage();
    await notifyFcmDevices(db, config, message);
    await notifyFcmDevices(db, config, message);
    expect(logins).toBe(1);
  });

  it("signs in again after Google refuses the cached token, without retrying the send", async () => {
    await addDevice("a");
    const google = mockGoogle(() => Response.json({ error: { code: 401 } }, { status: 401 }));
    const config = getFcmConfig(fcmEnv())!;
    const message = await storeMessage();
    await notifyFcmDevices(db, config, message);
    expect(google.sent).toHaveLength(1);
    await notifyFcmDevices(db, config, message);
    expect(google.logins).toHaveLength(2);
    expect(await pushNames()).toEqual(["a"]);
  });

  it("forgets only unregistered devices and logs nothing private", async () => {
    for (const name of ["ok", "gone", "unregistered", "broken", "offline"]) {
      await addDevice(name);
    }
    mockGoogle((token) => {
      if (token.endsWith("-gone")) return new Response("not json", { status: 404 });
      if (token.endsWith("-unregistered"))
        return Response.json(
          { error: { code: 400, details: [{ "@type": "x", errorCode: "UNREGISTERED" }] } },
          { status: 400 },
        );
      if (token.endsWith("-broken")) return new Response("secret detail", { status: 500 });
      if (token.endsWith("-offline")) throw new Error(`private detail ${token}`);
      return Response.json({ name: "x" });
    });
    await notifyFcmDevices(db, getFcmConfig(fcmEnv())!, await storeMessage());
    expect(await pushNames()).toEqual(["broken", "offline", "ok"]);
    expect(logs).toEqual(['{"event":"fcm_sent","sent":1,"expired":2,"failed":2}']);
  });

  it("keeps a token the phone replaced while the old one was being refused", async () => {
    const id = await addDevice("a");
    mockGoogle(async () => {
      await db.query("UPDATE device_tokens SET fcm_token = $2 WHERE id = $1", [
        id,
        fcmToken("replacement"),
      ]);
      return new Response(null, { status: 404 });
    });
    await notifyFcmDevices(db, getFcmConfig(fcmEnv())!, await storeMessage());
    expect(await pushNames()).toEqual(["a"]);
  });

  it("gives up after 5 seconds in total", async () => {
    await addDevice("slow");
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    mockGoogle(
      (_token, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
          deadline.abort();
        }),
    );
    await notifyFcmDevices(db, getFcmConfig(fcmEnv())!, await storeMessage());
    expect(timeout.mock.calls).toEqual([[5_000]]);
    expect(logs).toEqual(['{"event":"fcm_sent","sent":0,"expired":0,"failed":1}']);
    expect(await pushNames()).toEqual(["slow"]);
  });

  it("never throws when sign-in or the database fails, and logs no detail", async () => {
    await addDevice("a");
    const message = await storeMessage();
    vi.stubGlobal("fetch", async () => new Response("private detail", { status: 400 }));
    await notifyFcmDevices(db, getFcmConfig(fcmEnv())!, message);
    const broken = { ...db, query: async () => Promise.reject(new Error("private detail")) };
    await notifyFcmDevices(broken, getFcmConfig(fcmEnv())!, message);
    expect(logs).toEqual(['{"event":"fcm_failed"}', '{"event":"fcm_failed"}']);
  });

  it("stops after 20 messages in 10 minutes", async () => {
    await addDevice("a");
    const google = mockGoogle();
    const config = getFcmConfig(fcmEnv())!;
    const message = await storeMessage();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T10:00:01.000Z") });
    for (let i = 0; i < 21; i += 1) {
      await notifyFcmDevices(db, config, message);
    }
    expect(google.sent).toHaveLength(20);
    expect(logs.at(-1)).toBe('{"event":"fcm_skipped","reason":"rate_limited"}');
  });
});

describe("email webhook with phones", () => {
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
  function configure(values: Record<string, string>) {
    for (const [key, value] of Object.entries(values)) {
      vi.stubEnv(key, value);
    }
    resetEnvForTests();
  }
  /** Runs what the route handed to `after()`, as Next.js does once the response is sent. */
  async function runAfter() {
    expect(after).toHaveBeenCalledTimes(1);
    await (vi.mocked(after).mock.calls[0]![0] as () => Promise<void>)();
  }
  const addBrowser = () =>
    savePushSubscription(db, ownerId, {
      endpoint: "https://fcm.googleapis.com/fcm/send/browser",
      keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
      hideDetails: false,
    });

  it("notifies phones when only FCM is configured, after answering", async () => {
    configure(fcmEnv());
    await addDevice("phone");
    await addBrowser();
    const google = mockGoogle();
    expect((await deliver()).status).toBe(201);
    expect(google.sent).toEqual([]);
    await runAfter();
    expect(google.sent).toHaveLength(1);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("notifies browsers and phones, counting the email once against the limit", async () => {
    configure({ ...fcmEnv(), ...VAPID });
    await addDevice("phone");
    await addBrowser();
    const google = mockGoogle();
    expect((await deliver()).status).toBe(201);
    await runAfter();
    expect(google.sent).toHaveLength(1);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const { rows } = await db.query("SELECT scope, count FROM rate_limits");
    expect(rows).toEqual([{ scope: "push_send", count: 1 }]);
  });

  it("still notifies browsers when phones fail", async () => {
    configure({ ...fcmEnv(), ...VAPID });
    await addDevice("phone");
    await addBrowser();
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    expect((await deliver()).status).toBe(201);
    await runAfter();
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(logs).toContain('{"event":"fcm_failed"}');
  });

  it("still accepts mail with broken FCM settings", async () => {
    configure({ ...fcmEnv(), FCM_PRIVATE_KEY: "typo" });
    expect((await deliver()).status).toBe(201);
    expect(after).not.toHaveBeenCalled();
    expect(logs).toEqual(['{"event":"fcm_config_invalid"}']);
  });
});
