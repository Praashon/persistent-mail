import type { NextAuthConfig } from "next-auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DbClient, setDbForTests } from "@/lib/db/client";
import { resetEnvForTests } from "@/lib/env";

const captured = vi.hoisted(() => ({ config: null as null | (() => unknown) }));
vi.mock("next-auth", () => ({
  default: (config: () => unknown) => {
    captured.config = config;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
import "@/auth";

const query = vi.fn();
type JwtCallback = NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>;

function runJwt(params: Record<string, unknown>) {
  const { callbacks } = captured.config?.() as NextAuthConfig;
  return callbacks?.jwt?.(params as unknown as Parameters<JwtCallback>[0]);
}

const ownerToken = () => ({
  userId: "11111111-1111-4111-8111-111111111111",
  email: "owner@example.com",
  role: "owner",
  status: "active",
  needsInvite: false,
});

describe("Auth.js jwt callback", () => {
  beforeEach(() => {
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
    query.mockReset();
    setDbForTests({ query } as unknown as DbClient);
  });

  afterEach(() => {
    setDbForTests(null);
    vi.unstubAllEnvs();
    resetEnvForTests();
  });

  it("does not query the database on ordinary requests", async () => {
    expect(await runJwt({ token: ownerToken() })).toEqual(ownerToken());
    expect(query).not.toHaveBeenCalled();
  });

  it("re-reads the user on an explicit update", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: "x", email: "owner@example.com", role: "owner", status: "disabled" }],
    });
    expect(await runJwt({ token: ownerToken(), trigger: "update" })).toMatchObject({
      status: "disabled",
    });

    query.mockResolvedValueOnce({ rows: [] });
    const removed = await runJwt({ token: ownerToken(), trigger: "update" });
    expect(removed).not.toHaveProperty("userId");
    expect(removed).not.toHaveProperty("role");
  });

  it("keeps the session when the database fails during an update", async () => {
    query.mockRejectedValueOnce(new Error("connection lost"));
    expect(await runJwt({ token: ownerToken(), trigger: "update" })).toEqual(ownerToken());
  });
});
