import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_ACCOUNTS,
  DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL,
  DEFAULT_MAX_INBOXES_PER_ACCOUNT,
  DEFAULT_MAX_MESSAGES_PER_INBOX,
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  DEFAULT_MAX_STORED_BODY_BYTES,
  LOCAL_PART_LENGTH,
  WEBHOOK_HEADERS,
  buildWebhookCanonicalString,
  constantTimeEqualHex,
  encodeBase32128Bit,
  hexToBytes,
  isReservedLocalPart,
  isSafeLocalPart,
  isValidCustomLocalPart,
  isValidGeneratedLocalPart,
  isValidLocalPart,
  normalizeEmailAddress,
  parseRecipientAddress,
  sha256Hex,
  signWebhookRequest,
  verifyWebhookSignature,
} from "@persistent-mail/shared";
import { createPGliteDbClient, type DbClient } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import {
  assertMessageWritesAllowed,
  assertProvisioningAllowed,
  getDatabaseUsage,
  setDatabaseBytesOverrideForTests,
} from "@/lib/db/quota";
import { isDevAuthBypassEnabled, parseEnv, resetEnvForTests } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { recordAuditEvent, sanitizeAuditMetadata } from "@/lib/security/audit";
import { extractClientIp, hashClientIdentifier } from "@/lib/security/client-ip";
import { RATE_LIMIT_PRESETS, consumeRateLimit, getRateLimitCount } from "@/lib/security/rate-limit";
import { verifyTurnstileToken } from "@/lib/security/turnstile";

function makeValidRawEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "test",
    DATABASE_URL: "pglite://memory",
    AUTH_SECRET: "synthetic-auth-secret-value",
    AUTH_GOOGLE_ID: "synthetic-google-id",
    AUTH_GOOGLE_SECRET: "synthetic-google-secret",
    OWNER_EMAIL: "Owner@Example.COM",
    MAIL_DOMAIN: "MAIL.EXAMPLE.COM",
    EMAIL_WEBHOOK_SECRET: "synthetic-webhook-secret-value",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    CRON_SECRET: "synthetic-cron-secret-value",
    ...overrides,
  };
}

async function createMigratedTestDb(): Promise<DbClient> {
  const db = createPGliteDbClient("memory");
  await runMigrations(db);
  return db;
}

afterEach(() => {
  setDatabaseBytesOverrideForTests(null);
  resetEnvForTests();
  vi.restoreAllMocks();
});

describe("packages/shared address helpers", () => {
  it("encodes 128-bit values as 26-character lowercase RFC 4648 Base32", () => {
    expect(encodeBase32128Bit(new Uint8Array(16))).toBe("a".repeat(LOCAL_PART_LENGTH));
    expect(encodeBase32128Bit(new Uint8Array(16).fill(0xff))).toBe(`${"7".repeat(25)}4`);

    const seen = new Set<string>();
    for (let i = 0; i < 64; i += 1) {
      const encoded = encodeBase32128Bit(randomBytes(16));
      expect(encoded).toHaveLength(26);
      expect(isValidGeneratedLocalPart(encoded)).toBe(true);
      expect(isValidLocalPart(encoded)).toBe(true);
      expect(encoded).toMatch(/^[a-z2-7]{26}$/);
      seen.add(encoded);
    }
    expect(seen.size).toBe(64);
  });

  it("rejects wrong-length buffers for 128-bit Base32 encoding", () => {
    expect(() => encodeBase32128Bit(new Uint8Array(15))).toThrow(RangeError);
    expect(() => encodeBase32128Bit(new Uint8Array(17))).toThrow(RangeError);
  });

  it("normalizes and validates recipient addresses against the expected domain", () => {
    expect(normalizeEmailAddress("  User@Mail.Example.COM  ")).toBe("user@mail.example.com");

    expect(
      parseRecipientAddress("  AbCdEf234567AbCdEf234567Ab@MAIL.EXAMPLE.COM ", "mail.example.com"),
    ).toEqual({
      fullAddress: "abcdef234567abcdef234567ab@mail.example.com",
      localPart: "abcdef234567abcdef234567ab",
      domain: "mail.example.com",
    });

    expect(parseRecipientAddress("unknown@mail.example.com", "mail.example.com")).toEqual({
      fullAddress: "unknown@mail.example.com",
      localPart: "unknown",
      domain: "mail.example.com",
    });

    expect(parseRecipientAddress("user@other.example.net", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("user@@mail.example.com", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("<user@mail.example.com>", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("Alice <user@mail.example.com>", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("bad..dot@mail.example.com", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress(".leading@mail.example.com", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("trailing.@mail.example.com", "mail.example.com")).toBeNull();
    expect(parseRecipientAddress("line\nbreak@mail.example.com", "mail.example.com")).toBeNull();

    expect(isSafeLocalPart("valid.local+tag")).toBe(true);
    expect(isSafeLocalPart("invalid..dot")).toBe(false);
    expect(isValidLocalPart("short")).toBe(false);
  });

  it("validates custom local parts and keeps every valid one deliverable", () => {
    for (const valid of ["netflix", "github.alt", "my_site-2", "ab", "a".repeat(64)]) {
      expect(isValidCustomLocalPart(valid), valid).toBe(true);
      expect(
        parseRecipientAddress(`${valid}@mail.example.com`, "mail.example.com")?.localPart,
      ).toBe(valid);
    }
    for (const invalid of [
      "",
      "a",
      "a".repeat(65),
      ".netflix",
      "netflix.",
      "-netflix",
      "netflix-",
      "_netflix",
      "netflix_",
      "net..flix",
      "net flix",
      "net+flix",
      "net@flix",
      "netflíx",
      "netflix\n",
      "Netflix",
    ]) {
      expect(isValidCustomLocalPart(invalid), JSON.stringify(invalid)).toBe(false);
    }
  });

  it("recognizes reserved local parts regardless of case and surrounding spaces", () => {
    for (const reserved of ["hi", "postmaster", "abuse", "mailer-daemon", " HI ", "PostMaster"]) {
      expect(isReservedLocalPart(reserved), reserved).toBe(true);
    }
    expect(isReservedLocalPart("netflix")).toBe(false);
    expect(isReservedLocalPart("high")).toBe(false);
  });
});

describe("packages/shared webhook signing", () => {
  it("computes SHA-256, signs, verifies, and rejects tampering", async () => {
    const bodyBytes = new TextEncoder().encode("From: sender@example.com\r\n\r\nHello world");
    const secret = "test-hmac-secret";
    const timestamp = "1766154000";
    const nonce = "nonce-abc-123";

    const signed = await signWebhookRequest({
      secret,
      timestamp,
      nonce,
      envelopeFrom: "Sender@Example.COM",
      envelopeTo: "Inbox@Mail.Example.Com",
      bodyBytes,
    });

    const expectedSha = await sha256Hex(bodyBytes);
    expect(signed.bodySha256).toBe(expectedSha);
    expect(signed.canonicalString).toBe(
      buildWebhookCanonicalString({
        timestamp,
        nonce,
        envelopeFrom: "sender@example.com",
        envelopeTo: "inbox@mail.example.com",
        bodySha256: expectedSha,
      }),
    );
    expect(signed.headers[WEBHOOK_HEADERS.signature]).toBe(signed.signature);

    expect(
      await verifyWebhookSignature({
        secret,
        timestamp,
        nonce,
        envelopeFrom: "sender@example.com",
        envelopeTo: "inbox@mail.example.com",
        bodySha256: signed.bodySha256,
        signature: signed.signature,
      }),
    ).toBe(true);

    // Body digest mismatch
    const tamperedBodySha = await sha256Hex(new TextEncoder().encode("tampered"));
    expect(
      await verifyWebhookSignature({
        secret,
        timestamp,
        nonce,
        envelopeFrom: "sender@example.com",
        envelopeTo: "inbox@mail.example.com",
        bodySha256: tamperedBodySha,
        signature: signed.signature,
      }),
    ).toBe(false);

    // Header mismatch (nonce)
    expect(
      await verifyWebhookSignature({
        secret,
        timestamp,
        nonce: "nonce-other",
        envelopeFrom: "sender@example.com",
        envelopeTo: "inbox@mail.example.com",
        bodySha256: signed.bodySha256,
        signature: signed.signature,
      }),
    ).toBe(false);

    // Wrong secret
    expect(
      await verifyWebhookSignature({
        secret: "wrong-secret",
        timestamp,
        nonce,
        envelopeFrom: "sender@example.com",
        envelopeTo: "inbox@mail.example.com",
        bodySha256: signed.bodySha256,
        signature: signed.signature,
      }),
    ).toBe(false);

    // Constant-time hex helper checks
    expect(constantTimeEqualHex(signed.signature, signed.signature)).toBe(true);
    expect(constantTimeEqualHex(signed.signature, signed.signature.toUpperCase())).toBe(true);
    expect(
      constantTimeEqualHex(
        signed.signature,
        `${signed.signature.slice(0, -1)}0` === signed.signature
          ? `${signed.signature.slice(0, -1)}1`
          : `${signed.signature.slice(0, -1)}0`,
      ),
    ).toBe(false);
    expect(constantTimeEqualHex("abcd", "ab")).toBe(false);
    expect(constantTimeEqualHex("zzzz", "zzzz")).toBe(false);
    expect(() => hexToBytes("abc")).toThrow(RangeError);
  });
});

describe("database migrations and schema constraints", () => {
  it("applies 0001_initial_schema.sql idempotently and enforces constraints", async () => {
    const db = await createMigratedTestDb();
    try {
      const secondRun = await runMigrations(db);
      expect(secondRun.applied).toEqual([]);
      expect(secondRun.skipped).toContain("0001_initial_schema.sql");

      const stateRows = await db.query<{ id: number }>("SELECT id FROM service_state");
      expect(stateRows.rows).toEqual([{ id: 1 }]);

      await expect(db.query("INSERT INTO service_state (id) VALUES (2)")).rejects.toThrow();

      const ownerId = randomUUID();
      await db.query(
        `INSERT INTO users (id, oauth_subject, email, role, status)
         VALUES ($1, $2, $3, 'owner', 'active')`,
        [ownerId, "google-sub-owner", "owner@example.com"],
      );

      // Uppercase email violates CHECK (email = lower(email))
      await expect(
        db.query(
          `INSERT INTO users (id, oauth_subject, email, role, status)
           VALUES ($1, $2, $3, 'member', 'active')`,
          [randomUUID(), "google-sub-upper", "Upper@Example.com"],
        ),
      ).rejects.toThrow();

      const localPart = encodeBase32128Bit(randomBytes(16));
      await db.query(
        `INSERT INTO inboxes (id, user_id, local_part, status)
         VALUES ($1, $2, $3, 'active')`,
        [randomUUID(), ownerId, localPart],
      );

      // Duplicate local_part rejected
      await expect(
        db.query(
          `INSERT INTO inboxes (id, user_id, local_part, status)
           VALUES ($1, $2, $3, 'active')`,
          [randomUUID(), ownerId, localPart],
        ),
      ).rejects.toThrow();

      // Uppercase local_part rejected
      await expect(
        db.query(
          `INSERT INTO inboxes (id, user_id, local_part, status)
           VALUES ($1, $2, $3, 'active')`,
          [randomUUID(), ownerId, localPart.toUpperCase()],
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});

describe("src/lib/env", () => {
  it("validates env, applies defaults, and normalizes owner email and mail domain", () => {
    const parsed = parseEnv(makeValidRawEnv());
    expect(parsed.OWNER_EMAIL).toBe("owner@example.com");
    expect(parsed.MAIL_DOMAIN).toBe("mail.example.com");
    expect(parsed.MAX_ACCOUNTS).toBe(DEFAULT_MAX_ACCOUNTS);
    expect(parsed.MAX_INBOXES_PER_ACCOUNT).toBe(DEFAULT_MAX_INBOXES_PER_ACCOUNT);
    expect(parsed.MAX_ACTIVE_INBOXES_GLOBAL).toBe(DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL);
    expect(parsed.MAX_MESSAGES_PER_INBOX).toBe(DEFAULT_MAX_MESSAGES_PER_INBOX);
    expect(parsed.MAX_RAW_EMAIL_BYTES).toBe(DEFAULT_MAX_RAW_EMAIL_BYTES);
    expect(parsed.MAX_STORED_BODY_BYTES).toBe(DEFAULT_MAX_STORED_BODY_BYTES);
    expect(parsed.DEV_AUTH_BYPASS).toBe(false);
  });

  it("defaults to personal mode: 1 account, 15 inboxes, and optional Turnstile keys", () => {
    const parsed = parseEnv(
      makeValidRawEnv({
        TURNSTILE_SECRET_KEY: undefined,
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
      }),
    );
    expect(parsed.TURNSTILE_SECRET_KEY).toBe("");
    expect(parsed.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe("");
    expect(parsed.MAX_ACCOUNTS).toBe(1);
    expect(parsed.MAX_INBOXES_PER_ACCOUNT).toBe(15);
    expect(parsed.MAX_ACTIVE_INBOXES_GLOBAL).toBe(15);
  });

  it("defaults SESSION_MAX_AGE_DAYS to 180 and accepts only whole days from 1 to 365", () => {
    const parseDays = (value?: string) =>
      parseEnv(makeValidRawEnv({ SESSION_MAX_AGE_DAYS: value })).SESSION_MAX_AGE_DAYS;

    expect(parseDays()).toBe(180);
    expect(parseDays("")).toBe(180);
    expect(parseDays("1")).toBe(1);
    expect(parseDays("365")).toBe(365);
    for (const invalid of ["0", "-1", "366", "1.5", "forever"]) {
      expect(() => parseDays(invalid)).toThrow(/SESSION_MAX_AGE_DAYS/);
    }
  });

  it("throws when DEV_AUTH_BYPASS=true in NODE_ENV=production or VERCEL_ENV=production", () => {
    expect(() =>
      parseEnv(makeValidRawEnv({ NODE_ENV: "production", DEV_AUTH_BYPASS: "true" })),
    ).toThrow(/DEV_AUTH_BYPASS/);

    expect(() =>
      parseEnv(
        makeValidRawEnv({
          NODE_ENV: "development",
          VERCEL_ENV: "production",
          DEV_AUTH_BYPASS: "true",
        }),
      ),
    ).toThrow(/DEV_AUTH_BYPASS/);

    const devBypass = parseEnv(
      makeValidRawEnv({
        NODE_ENV: "development",
        DEV_AUTH_BYPASS: "true",
        AUTH_GOOGLE_ID: "",
        AUTH_GOOGLE_SECRET: "",
      }),
    );
    expect(isDevAuthBypassEnabled(devBypass)).toBe(true);
    expect(
      isDevAuthBypassEnabled({
        NODE_ENV: "production",
        VERCEL_ENV: undefined,
        DEV_AUTH_BYPASS: true,
      }),
    ).toBe(false);
  });

  it("rejects inverted quota thresholds and never echoes secret values in errors", () => {
    const secretMarker = "super-sensitive-secret-do-not-leak";
    expect(() =>
      parseEnv(
        makeValidRawEnv({
          EMAIL_WEBHOOK_SECRET: secretMarker,
          QUOTA_PROVISIONING_STOP_PCT: "95",
          QUOTA_WRITE_PAUSE_PCT: "90",
        }),
      ),
    ).toThrow(/QUOTA_PROVISIONING_STOP_PCT/);

    try {
      parseEnv(
        makeValidRawEnv({
          AUTH_SECRET: "",
          EMAIL_WEBHOOK_SECRET: secretMarker,
        }),
      );
      expect.unreachable("Expected parseEnv to throw");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain("AUTH_SECRET");
      expect(message).not.toContain(secretMarker);
    }
  });
});

describe("client IP hashing and fixed-window rate limiting", () => {
  it("extracts client IP safely and hashes identifiers with HMAC", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "203.0.113.10, 198.51.100.1",
      "cf-connecting-ip": "198.51.100.2",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.10");

    const rawIp = "203.0.113.10";
    const hashA = hashClientIdentifier("invite_request", rawIp, "secret-1");
    const hashB = hashClientIdentifier("invite_redeem_fail", rawIp, "secret-1");
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).not.toBe(rawIp);
    expect(hashA).not.toBe(hashB);
  });

  it("atomically increments fixed-window limits and blocks at limit + 1", async () => {
    const db = await createMigratedTestDb();
    try {
      const rawIp = "203.0.113.42";
      const identifierHash = hashClientIdentifier("invite_request", rawIp, "rl-secret");
      const now = new Date("2026-12-19T12:00:00.000Z");

      const initial = await getRateLimitCount(db, {
        ...RATE_LIMIT_PRESETS.invite_request,
        identifierHash,
        now,
      });
      expect(initial.count).toBe(0);
      expect(initial.allowed).toBe(true);

      const results = await Promise.all([
        consumeRateLimit(db, { ...RATE_LIMIT_PRESETS.invite_request, identifierHash, now }),
        consumeRateLimit(db, { ...RATE_LIMIT_PRESETS.invite_request, identifierHash, now }),
        consumeRateLimit(db, { ...RATE_LIMIT_PRESETS.invite_request, identifierHash, now }),
      ]);
      expect(results.every((r) => r.allowed)).toBe(true);
      expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual([1, 2, 3]);

      const blocked = await consumeRateLimit(db, {
        ...RATE_LIMIT_PRESETS.invite_request,
        identifierHash,
        now,
      });
      expect(blocked.allowed).toBe(false);
      expect(blocked.count).toBe(4);
      expect(blocked.remaining).toBe(0);

      const rows = await db.query<{ identifier_hash: string }>(
        "SELECT identifier_hash FROM rate_limits",
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]?.identifier_hash).toBe(identifierHash);
      expect(rows.rows[0]?.identifier_hash).not.toContain(rawIp);
    } finally {
      await db.close();
    }
  });
});

describe("audit metadata sanitization and persistence", () => {
  it("strips disallowed keys, bounds oversized metadata, and persists events", async () => {
    const clean = sanitizeAuditMetadata({
      role: "owner",
      reasonCode: "manual_review",
      inboxId: "inbox-1",
      text_body: "secret email text",
      sanitized_html: "<p>secret</p>",
      webhookSecret: "whsec",
      accessToken: "tok",
      inviteCode: "INV-123",
      code: "RAW",
      clientIp: "198.51.100.99",
      nested: {
        ok: true,
        password: "pw",
        cookie: "sid=1",
        authorization: "Bearer xyz",
        raw_ip: "203.0.113.1",
      },
    });

    expect(clean).toEqual({
      role: "owner",
      reasonCode: "manual_review",
      inboxId: "inbox-1",
      nested: { ok: true },
    });

    const oversized: Record<string, string> = {};
    for (let i = 0; i < 20; i += 1) {
      oversized[`field_${i}`] = "x".repeat(200);
    }
    expect(sanitizeAuditMetadata(oversized)).toEqual({
      truncated: true,
      originalKeyCount: 20,
    });

    const db = await createMigratedTestDb();
    try {
      const event = await recordAuditEvent(db, {
        actorUserId: null,
        action: "test.action",
        targetType: "inbox",
        targetId: "inbox-1",
        metadata: { status: "ok", message_body: "MUST_NOT_APPEAR" },
      });
      const rows = await db.query<{ metadata_json: Record<string, unknown> }>(
        "SELECT metadata_json FROM audit_events WHERE id = $1",
        [event.id],
      );
      expect(rows.rows[0]?.metadata_json).toEqual({ status: "ok" });
    } finally {
      await db.close();
    }
  });
});

describe("database storage quota gating", () => {
  it("enforces 75% provisioning stop and 90% write pause thresholds", async () => {
    const db = await createMigratedTestDb();
    const env = parseEnv(makeValidRawEnv({ DB_QUOTA_BYTES: "1000" }));

    try {
      setDatabaseBytesOverrideForTests(749);
      const below = await getDatabaseUsage(db, env);
      expect(below.provisioningPaused).toBe(false);
      expect(below.writesPaused).toBe(false);
      await expect(assertProvisioningAllowed(db, env)).resolves.toMatchObject({ isOverride: true });
      await expect(assertMessageWritesAllowed(db, env)).resolves.toMatchObject({
        isOverride: true,
      });

      setDatabaseBytesOverrideForTests(750);
      await expect(assertProvisioningAllowed(db, env)).rejects.toMatchObject({
        status: 503,
        code: "QUOTA_PROVISIONING_PAUSED",
        retryable: true,
      });
      await expect(assertMessageWritesAllowed(db, env)).resolves.toMatchObject({
        provisioningPaused: true,
        writesPaused: false,
      });

      setDatabaseBytesOverrideForTests(900);
      await expect(assertProvisioningAllowed(db, env)).rejects.toMatchObject({
        code: "QUOTA_PROVISIONING_PAUSED",
      });
      await expect(assertMessageWritesAllowed(db, env)).rejects.toMatchObject({
        status: 503,
        code: "QUOTA_WRITES_PAUSED",
        retryable: true,
      });

      // Live PGlite pg_database_size query
      setDatabaseBytesOverrideForTests(null);
      const live = await getDatabaseUsage(db, env);
      expect(live.isOverride).toBe(false);
      expect(live.usedBytes).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });
});

describe("Turnstile verification", () => {
  it("handles success, failure, empty inputs, and network errors safely", async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ success: true, hostname: "example.com" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const okResult = await verifyTurnstileToken({
      token: "valid-token",
      remoteIp: "203.0.113.5",
      secretKey: "test-secret",
      fetchImpl: okFetch,
    });
    expect(okResult).toEqual({
      success: true,
      errorCodes: [],
      hostname: "example.com",
    });
    expect(okFetch).toHaveBeenCalledTimes(1);

    const failFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(
      await verifyTurnstileToken({
        token: "bad-token",
        secretKey: "test-secret",
        fetchImpl: failFetch,
      }),
    ).toEqual({
      success: false,
      errorCodes: ["invalid-input-response"],
    });

    const errorFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("network down"));
    expect(
      await verifyTurnstileToken({
        token: "any-token",
        secretKey: "super-secret-value",
        fetchImpl: errorFetch,
      }),
    ).toEqual({
      success: false,
      errorCodes: ["verification_unavailable"],
    });

    const skipFetch = vi.fn<typeof fetch>();
    expect(
      await verifyTurnstileToken({
        token: "   ",
        secretKey: "test-secret",
        fetchImpl: skipFetch,
      }),
    ).toEqual({
      success: false,
      errorCodes: ["missing-input-response"],
    });
    expect(skipFetch).not.toHaveBeenCalled();
  });
});

describe("src/lib/http/errors", () => {
  it("formats AppError and unknown errors without leaking raw error details to logs", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const appResponse = jsonErrorResponse(
      new AppError(403, "FORBIDDEN", "Access denied.", false, { "X-Custom": "1" }),
    );
    expect(appResponse.status).toBe(403);
    expect(appResponse.headers.get("Cache-Control")).toBe("no-store");
    expect(appResponse.headers.get("X-Custom")).toBe("1");
    expect(await appResponse.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Access denied.",
        retryable: false,
      },
    });

    const sensitiveMessage = "RAW_BODY_DO_NOT_LOG secret=abc";
    const unknownResponse = jsonErrorResponse(new Error(sensitiveMessage));
    expect(unknownResponse.status).toBe(500);
    const unknownBody = await unknownResponse.json();
    expect(unknownBody).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        retryable: true,
      },
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = String(errorSpy.mock.calls[0]?.[0] ?? "");
    expect(JSON.parse(logged)).toEqual({
      status: 500,
      code: "INTERNAL_ERROR",
      retryable: true,
    });
    expect(logged).not.toContain(sensitiveMessage);
  });
});
