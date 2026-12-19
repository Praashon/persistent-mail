import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  DEFAULT_MAX_STORED_BODY_BYTES,
  WEBHOOK_HEADERS,
  WEBHOOK_REPLAY_WINDOW_SECONDS,
  signWebhookRequest,
} from "@persistent-mail/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/webhooks/email/route";
import { createPGliteDbClient, setDbForTests, type DbClient } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { setDatabaseBytesOverrideForTests } from "@/lib/db/quota";
import { resetEnvForTests } from "@/lib/env";
import { parseCloudflareAuthResults } from "@/lib/mail/auth-results";
import { extractCandidates } from "@/lib/mail/extract-candidates";
import { parseInboundMime } from "@/lib/mail/parse-mime";
import { sanitizeAndBoundBodies, sanitizeEmailHtml } from "@/lib/mail/sanitize";
import { processInboundEmailWebhook, type InboundEmailEnv } from "@/lib/services/inbound-email";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests", "fixtures", "emails");
const TEST_DOMAIN = "mail.example.com";
const TEST_SECRET = "test-inbound-webhook-secret-0123456789";
const ACTIVE_LOCAL_PART = "abcdefghijklmnop234567abcd";
const DELETED_LOCAL_PART = "zzzzzzzzzzzzzzzzzzzzzzzzzz";
const UNKNOWN_LOCAL_PART = "qqqqqqqqqqqqqqqqqqqqqqqqqq";

const TEST_ENV: InboundEmailEnv = {
  MAIL_DOMAIN: TEST_DOMAIN,
  EMAIL_WEBHOOK_SECRET: TEST_SECRET,
  MAX_RAW_EMAIL_BYTES: DEFAULT_MAX_RAW_EMAIL_BYTES,
  MAX_STORED_BODY_BYTES: DEFAULT_MAX_STORED_BODY_BYTES,
  MAX_MESSAGES_PER_INBOX: 100,
  DB_QUOTA_BYTES: 1_000_000_000,
  QUOTA_PROVISIONING_STOP_PCT: 75,
  QUOTA_WRITE_PAUSE_PCT: 90,
};

async function loadFixture(name: string): Promise<Uint8Array> {
  const buf = await readFile(path.join(FIXTURES_DIR, name));
  return new Uint8Array(buf);
}

async function buildSignedRequest(options: {
  bodyBytes: Uint8Array;
  envelopeTo?: string;
  envelopeFrom?: string;
  timestamp?: string;
  nonce?: string;
  secret?: string;
  headersOverride?: Record<string, string | null>;
}): Promise<Request> {
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const nonce = options.nonce ?? crypto.randomUUID();
  const envelopeFrom = options.envelopeFrom ?? "sender@example.com";
  const envelopeTo = options.envelopeTo ?? `${ACTIVE_LOCAL_PART}@${TEST_DOMAIN}`;
  const signed = await signWebhookRequest({
    secret: options.secret ?? TEST_SECRET,
    timestamp,
    nonce,
    envelopeFrom,
    envelopeTo,
    bodyBytes: options.bodyBytes,
  });

  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    ...signed.headers,
  });
  if (options.headersOverride) {
    for (const [key, value] of Object.entries(options.headersOverride)) {
      if (value === null) {
        headers.delete(key);
      } else {
        headers.set(key, value);
      }
    }
  }

  const bodyBuffer = options.bodyBytes.buffer.slice(
    options.bodyBytes.byteOffset,
    options.bodyBytes.byteOffset + options.bodyBytes.byteLength,
  ) as ArrayBuffer;

  return new Request("http://127.0.0.1:3000/api/webhooks/email", {
    method: "POST",
    headers,
    body: bodyBuffer,
  });
}

function setProcessEnvForRoute(): void {
  process.env.DATABASE_URL = "pglite://memory";
  process.env.AUTH_SECRET = "test-auth-secret";
  process.env.AUTH_GOOGLE_ID = "test-google-id";
  process.env.AUTH_GOOGLE_SECRET = "test-google-secret";
  process.env.OWNER_EMAIL = "owner@example.com";
  process.env.MAIL_DOMAIN = TEST_DOMAIN;
  process.env.EMAIL_WEBHOOK_SECRET = TEST_SECRET;
  process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-turnstile-site-key";
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.MAX_RAW_EMAIL_BYTES = String(DEFAULT_MAX_RAW_EMAIL_BYTES);
  process.env.MAX_STORED_BODY_BYTES = String(DEFAULT_MAX_STORED_BODY_BYTES);
  process.env.MAX_MESSAGES_PER_INBOX = "100";
  resetEnvForTests();
}

describe("Mail parsing, auth-results, extraction, and sanitization", () => {
  it("parses plain text, HTML, multipart attachments (metadata only), and malformed headers", async () => {
    const plain = await parseInboundMime(await loadFixture("plain.eml"));
    expect(plain.subject).toBe("Hello Plain Text");
    expect(plain.textBody).toContain("Hello from the plain text fixture.");
    expect(plain.attachments).toEqual([]);

    const html = await parseInboundMime(await loadFixture("html.eml"));
    expect(html.subject).toBe("HTML Formatting Fixture");
    expect(html.rawHtml).toContain("<strong>bold</strong>");
    expect(html.headers.some((h) => h.name === "from")).toBe(true);

    const multipart = await parseInboundMime(await loadFixture("multipart-attachments.eml"));
    expect(multipart.attachments).toHaveLength(2);
    expect(multipart.attachments[0]?.filename).toBe("statement-december.pdf");
    expect(multipart.attachments[0]?.mimeType).toBe("application/pdf");
    expect(multipart.attachments[0]?.sizeBytes).toBeGreaterThan(0);
    expect(multipart.attachments[1]?.filename).toBe("inline-logo.png");
    expect(multipart.attachments[1]?.mimeType).toBe("image/png");
    expect(multipart.attachments[1]?.sizeBytes).toBeGreaterThan(0);
    expect(JSON.stringify(multipart.attachments)).not.toContain("content");
    expect(JSON.stringify(multipart.attachments)).not.toContain("U0VDUkVUX");

    const malformed = await parseInboundMime(await loadFixture("malformed-headers.eml"));
    expect(malformed.subject).toContain("Folded Header");
    expect(malformed.textBody).toContain("Body survives malformed headers gracefully.");
    expect(malformed.headers.some((h) => h.name === "x-custom-untrusted")).toBe(false);
  });

  it("trusts only the first Authentication-Results header when authserv-id is mx.cloudflare.net", async () => {
    const genuine = parseCloudflareAuthResults(await loadFixture("auth-genuine.eml"));
    expect(genuine).toEqual({
      available: true,
      authservId: "mx.cloudflare.net",
      spf: "pass",
      dkim: "pass",
      dmarc: "pass",
      informationalOnly: true,
    });

    const spoofed = parseCloudflareAuthResults(await loadFixture("auth-spoofed.eml"));
    expect(spoofed).toEqual({
      available: false,
      reason: "untrusted_authserv_id",
      authservId: "attacker.example",
      informationalOnly: true,
    });

    const missing = parseCloudflareAuthResults(await loadFixture("plain.eml"));
    expect(missing).toEqual({
      available: false,
      reason: "missing",
      informationalOnly: true,
    });
  });

  it("sanitizes XSS, tracking pixels, forms, remote styles, and unsafe links", async () => {
    const parsed = await parseInboundMime(await loadFixture("xss-tracking.eml"));
    const clean = sanitizeEmailHtml(parsed.rawHtml);

    expect(clean).toContain("Hello safe text");
    expect(clean).toContain('href="https://safe.example/verify?token=abc"');
    expect(clean).toContain('href="mailto:support@example.com"');
    expect(clean).toContain('rel="noopener noreferrer nofollow"');
    expect(clean).toContain('target="_blank"');

    const lowered = clean.toLowerCase();
    for (const forbidden of [
      "<script",
      "xss-script",
      "<style",
      "<link",
      "<meta",
      "<img",
      "tracker.example",
      "<form",
      "<input",
      "<button",
      "<iframe",
      "<object",
      "<embed",
      "<svg",
      "<math",
      "onclick=",
      "onerror=",
      "onload=",
      "style=",
      "javascript:",
      "data:text/html",
      "http://insecure.example",
      "//proto-relative.example",
    ]) {
      expect(lowered).not.toContain(forbidden);
    }
  });

  it("filters false positives in OTP corpus and surfaces genuine codes and HTTPS-only links", async () => {
    const parsed = await parseInboundMime(await loadFixture("otp-corpus.eml"));
    const candidates = extractCandidates({
      textBody: parsed.textBody,
      rawHtml: parsed.rawHtml,
    });

    const otpValues = candidates.otps.map((o) => o.value);
    expect(otpValues).toContain("482913");
    expect(otpValues).toContain("K9P4-M2");
    for (const candidate of candidates.otps) {
      expect(candidate.heuristic).toBe(true);
    }

    for (const falsePositive of [
      "2024",
      "2025",
      "2026",
      "2027",
      "2028",
      "2035",
      "2834",
      "0198",
      "94107",
      "10001",
      "492817",
      "883920",
      "88442211",
      "918273",
      "1234",
      "4500",
      "654321",
      "112233",
      "445566",
      "a1b2c3",
    ]) {
      expect(otpValues).not.toContain(falsePositive);
    }

    expect(candidates.links.length).toBeGreaterThanOrEqual(1);
    expect(candidates.links[0]?.url).toBe(
      "https://auth.example.com/verify?token=synthetic-token-123",
    );
    expect(candidates.links[0]?.heuristic).toBe(true);
    for (const link of candidates.links) {
      expect(link.url.startsWith("https://")).toBe(true);
      expect(link.url).not.toContain("unsubscribe");
    }
  });

  it("caps combined UTF-8 body at 64 KiB cleanly without breaking multi-byte characters", () => {
    const longText = "🔐".repeat(25_000); // 100,000 UTF-8 bytes
    const longHtml = `<p>${"é".repeat(40_000)}</p>`; // ~80,007 UTF-8 bytes

    const result = sanitizeAndBoundBodies({
      textBody: longText,
      rawHtml: longHtml,
      maxStoredBodyBytes: DEFAULT_MAX_STORED_BODY_BYTES,
    });

    const combinedBytes =
      Buffer.byteLength(result.textBody, "utf8") + Buffer.byteLength(result.sanitizedHtml, "utf8");
    expect(result.bodyTruncated).toBe(true);
    expect(combinedBytes).toBeLessThanOrEqual(DEFAULT_MAX_STORED_BODY_BYTES);
    expect(result.textBody).not.toContain("\uFFFD");
    expect(result.sanitizedHtml).not.toContain("\uFFFD");
  });
});

describe("Inbound email webhook route and transactional persistence", () => {
  let db: DbClient;
  let userId: string;
  let activeInboxId: string;

  beforeEach(async () => {
    setProcessEnvForRoute();
    setDatabaseBytesOverrideForTests(1_000_000); // 0.1% quota
    db = createPGliteDbClient("memory");
    await runMigrations(db);
    setDbForTests(db);

    userId = crypto.randomUUID();
    activeInboxId = crypto.randomUUID();
    await db.query(
      `INSERT INTO users (id, oauth_provider, oauth_subject, email, role, status)
       VALUES ($1, 'google', 'sub-1', 'owner@example.com', 'owner', 'active')`,
      [userId],
    );
    await db.query(
      `INSERT INTO inboxes (id, user_id, local_part, status)
       VALUES ($1, $2, $3, 'active')`,
      [activeInboxId, userId, ACTIVE_LOCAL_PART],
    );
    await db.query(
      `INSERT INTO inboxes (id, user_id, local_part, status, deleted_at)
       VALUES ($1, $2, $3, 'deleted', NOW())`,
      [crypto.randomUUID(), userId, DELETED_LOCAL_PART],
    );
  });

  afterEach(async () => {
    setDatabaseBytesOverrideForTests(null);
    setDbForTests(null);
    resetEnvForTests();
    vi.restoreAllMocks();
    await db.close();
  });

  it("returns 405 with Allow: POST for GET, PUT, PATCH, and DELETE", async () => {
    for (const handler of [GET, PUT, PATCH, DELETE]) {
      const response = await handler();
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("POST");
    }
  });

  it("rejects missing/malformed headers (400), stale timestamp (401), bad signature (401), and wrong domain (422)", async () => {
    const body = await loadFixture("plain.eml");

    const missingHeaderReq = await buildSignedRequest({
      bodyBytes: body,
      headersOverride: { [WEBHOOK_HEADERS.nonce]: null },
    });
    expect((await POST(missingHeaderReq)).status).toBe(400);

    const staleReq = await buildSignedRequest({
      bodyBytes: body,
      timestamp: String(Math.floor(Date.now() / 1000) - WEBHOOK_REPLAY_WINDOW_SECONDS - 10),
    });
    expect((await POST(staleReq)).status).toBe(401);

    const badSigReq = await buildSignedRequest({
      bodyBytes: body,
      secret: "wrong-secret",
    });
    expect((await POST(badSigReq)).status).toBe(401);

    const tamperedBodyReq = await buildSignedRequest({ bodyBytes: body });
    const headersCopy = new Headers(tamperedBodyReq.headers);
    const tamperedReq = new Request(tamperedBodyReq.url, {
      method: "POST",
      headers: headersCopy,
      body: new TextEncoder().encode("tampered payload"),
    });
    expect((await POST(tamperedReq)).status).toBe(401);

    const badDomainReq = await buildSignedRequest({
      bodyBytes: body,
      envelopeTo: `${ACTIVE_LOCAL_PART}@wrong.example.com`,
    });
    expect((await POST(badDomainReq)).status).toBe(422);
  });

  it("returns 413 for 2 MiB + 1 and 201 for exact 2 MiB raw email", async () => {
    const overLimit = new Uint8Array(DEFAULT_MAX_RAW_EMAIL_BYTES + 1);
    overLimit.set(new TextEncoder().encode("From: a@example.com\r\nSubject: Big\r\n\r\n"), 0);
    overLimit.fill(0x78, 40);
    const overReq = await buildSignedRequest({ bodyBytes: overLimit });
    expect((await POST(overReq)).status).toBe(413);

    const exactLimit = new Uint8Array(DEFAULT_MAX_RAW_EMAIL_BYTES);
    exactLimit.set(
      new TextEncoder().encode("From: a@example.com\r\nSubject: Exact2MiB\r\n\r\n"),
      0,
    );
    exactLimit.fill(0x79, 45);
    const exactReq = await buildSignedRequest({ bodyBytes: exactLimit });
    const exactRes = await POST(exactReq);
    expect(exactRes.status).toBe(201);
    const json = (await exactRes.json()) as { ok: boolean; bodyTruncated: boolean };
    expect(json.ok).toBe(true);
    expect(json.bodyTruncated).toBe(true);
  });

  it("returns 404 for unknown recipient and deleted tombstone without storing messages or nonces", async () => {
    const body = await loadFixture("plain.eml");

    const unknownRes = await POST(
      await buildSignedRequest({
        bodyBytes: body,
        envelopeTo: `${UNKNOWN_LOCAL_PART}@${TEST_DOMAIN}`,
      }),
    );
    expect(unknownRes.status).toBe(404);

    const deletedRes = await POST(
      await buildSignedRequest({
        bodyBytes: body,
        envelopeTo: `${DELETED_LOCAL_PART}@${TEST_DOMAIN}`,
      }),
    );
    expect(deletedRes.status).toBe(404);

    const msgCount = await db.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM messages",
    );
    expect(msgCount.rows[0]?.count).toBe("0");
    const nonceCount = await db.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM webhook_nonces",
    );
    expect(nonceCount.rows[0]?.count).toBe("0");
  });

  it("extracts OTP past byte 65536 BEFORE storage truncation and stores zero attachment bytes", async () => {
    const padding = "x".repeat(70_000);
    const raw = [
      "Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass",
      "From: Security <security@example.com>",
      `To: ${ACTIVE_LOCAL_PART}@${TEST_DOMAIN}`,
      "Subject: Long message with OTP at end",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="LONGBOUND"',
      "",
      "--LONGBOUND",
      "Content-Type: text/plain; charset=utf-8",
      "",
      padding,
      "",
      "Your verification code is: 739154",
      "Verify: https://security.example.com/verify?token=long-msg-token",
      "--LONGBOUND",
      'Content-Type: application/octet-stream; name="secret.bin"',
      'Content-Disposition: attachment; filename="secret.bin"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("DO_NOT_STORE_ATTACHMENT_BYTES").toString("base64"),
      "--LONGBOUND--",
      "",
    ].join("\r\n");

    const res = await POST(await buildSignedRequest({ bodyBytes: new TextEncoder().encode(raw) }));
    expect(res.status).toBe(201);

    const row = await db.query<{
      text_body: string;
      sanitized_html: string;
      body_truncated: boolean;
      attachments_json: Array<{ filename: string | null; mimeType: string; sizeBytes: number }>;
      extracted_candidates_json: {
        otps: Array<{ value: string; heuristic: boolean }>;
        links: Array<{ url: string; heuristic: boolean }>;
      };
      auth_summary_json: { available: boolean; spf?: string; informationalOnly: boolean };
    }>("SELECT * FROM messages");

    const msg = row.rows[0];
    expect(msg).toBeDefined();
    expect(msg?.body_truncated).toBe(true);
    expect(Buffer.byteLength(msg?.text_body ?? "", "utf8")).toBeLessThanOrEqual(
      DEFAULT_MAX_STORED_BODY_BYTES,
    );
    expect(msg?.text_body).not.toContain("739154");
    expect(msg?.extracted_candidates_json.otps.map((o) => o.value)).toContain("739154");
    expect(msg?.extracted_candidates_json.links[0]?.url).toBe(
      "https://security.example.com/verify?token=long-msg-token",
    );
    expect(msg?.attachments_json).toEqual([
      {
        filename: "secret.bin",
        mimeType: "application/octet-stream",
        sizeBytes: Buffer.byteLength("DO_NOT_STORE_ATTACHMENT_BYTES", "utf8"),
      },
    ]);
    expect(JSON.stringify(msg)).not.toContain("DO_NOT_STORE_ATTACHMENT_BYTES");
    expect(JSON.stringify(msg)).not.toContain(
      Buffer.from("DO_NOT_STORE_ATTACHMENT_BYTES").toString("base64"),
    );
    expect(msg?.auth_summary_json.available).toBe(true);
    expect(msg?.auth_summary_json.spf).toBe("pass");
    expect(msg?.auth_summary_json.informationalOnly).toBe(true);
  });

  it("rejects replayed nonce (409) and allows at-least-once redelivery with a fresh nonce (201)", async () => {
    const body = await loadFixture("plain.eml");
    const fixedNonce = "replay-test-nonce-123456";

    const first = await POST(await buildSignedRequest({ bodyBytes: body, nonce: fixedNonce }));
    expect(first.status).toBe(201);

    const replay = await POST(await buildSignedRequest({ bodyBytes: body, nonce: fixedNonce }));
    expect(replay.status).toBe(409);

    const redelivery = await POST(
      await buildSignedRequest({ bodyBytes: body, nonce: "fresh-redelivery-nonce-789" }),
    );
    expect(redelivery.status).toBe(201);

    const count = await db.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM messages");
    expect(count.rows[0]?.count).toBe("2");
  });

  it("returns retryable 503 at 90% DB quota without storing or acknowledging message", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setDatabaseBytesOverrideForTests(900_000_000); // exactly 90%

    const res = await POST(await buildSignedRequest({ bodyBytes: await loadFixture("plain.eml") }));
    expect(res.status).toBe(503);
    const payload = (await res.json()) as { error: { code: string; retryable: boolean } };
    expect(payload.error.code).toBe("QUOTA_WRITES_PAUSED");
    expect(payload.error.retryable).toBe(true);
    expect(warnSpy).toHaveBeenCalled();

    const count = await db.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM messages");
    expect(count.rows[0]?.count).toBe("0");
  });

  it("returns retryable 503 on database outage", async () => {
    const failingDb: DbClient = {
      async query() {
        throw new Error("connection refused");
      },
      async exec() {
        throw new Error("connection refused");
      },
      async withTransaction() {
        throw new Error("connection refused");
      },
      async close() {
        return undefined;
      },
    };

    const req = await buildSignedRequest({ bodyBytes: await loadFixture("plain.eml") });
    await expect(
      processInboundEmailWebhook(req, { db: failingDb, env: TEST_ENV }),
    ).rejects.toMatchObject({
      status: 503,
      code: "DATABASE_UNAVAILABLE",
      retryable: true,
    });
  });

  it("evicts oldest message on 101st insert keeping strictly newest 100 ordered (received_at DESC, id DESC)", async () => {
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const insertedIds: Array<{ id: string; receivedAtMs: number }> = [];

    // Seed 100 messages with deterministic timestamps and ties on the oldest timestamp.
    for (let i = 0; i < 100; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const receivedAtMs = i < 2 ? baseMs : baseMs + i * 1000;
      await db.query(
        `INSERT INTO messages (id, inbox_id, received_at, sender, subject, text_body, raw_size_bytes)
         VALUES ($1, $2, $3, 'seed@example.com', $4, 'seed', 10)`,
        [id, activeInboxId, new Date(receivedAtMs).toISOString(), `Seed ${i}`],
      );
      insertedIds.push({ id, receivedAtMs });
    }

    const body = await loadFixture("plain.eml");
    const newestTime = new Date(baseMs + 200_000);
    const req = await buildSignedRequest({
      bodyBytes: body,
      timestamp: String(Math.floor(newestTime.getTime() / 1000)),
    });
    const result = await processInboundEmailWebhook(req, {
      db,
      env: TEST_ENV,
      now: () => newestTime,
    });

    const rows = await db.query<{ id: string; received_at: string }>(
      `SELECT id, received_at::text AS received_at
       FROM messages
       WHERE inbox_id = $1
       ORDER BY received_at DESC, id DESC`,
      [activeInboxId],
    );

    expect(rows.rows).toHaveLength(100);
    expect(result.evictedCount).toBe(1);
    expect(rows.rows[0]?.id).toBe(result.messageId);
    // Among the two messages tied at baseMs, id ...000000000000 is lower than ...000000000001 and must be evicted first.
    const remainingIds = new Set(rows.rows.map((r) => r.id));
    expect(remainingIds.has("00000000-0000-4000-8000-000000000000")).toBe(false);
    expect(remainingIds.has("00000000-0000-4000-8000-000000000001")).toBe(true);
  });
});
