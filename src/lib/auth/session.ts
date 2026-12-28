import { headers } from "next/headers";
import { getDb } from "@/lib/db/client";
import { AppError } from "@/lib/http/errors";
import { sha256Hex } from "@/lib/services/devices";

export type SessionUser = {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
  /** Set only when a paired device signed the request with its token. */
  deviceId?: string;
};

export type PendingInviteSession = {
  oauthSubject: string;
  email: string;
  needsInvite: true;
};

export type OptionalSessionResult = {
  user?: SessionUser;
  pendingInvite?: PendingInviteSession;
};

type SessionProvider = () => Promise<OptionalSessionResult>;

let sessionProviderOverride: SessionProvider | null = null;

export function setSessionProviderForTests(fn: SessionProvider | null): void {
  sessionProviderOverride = fn;
}

interface LiveUserRow extends Record<string, unknown> {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
}

function toSessionUser(row: LiveUserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    status: row.status,
  };
}

async function getDeviceSession(token: string): Promise<OptionalSessionResult> {
  const db = getDb();
  const { rows } = await db.query<LiveUserRow & { device_id: string; stale: boolean }>(
    `
      SELECT u.id, u.email, u.role, u.status, d.id AS device_id,
             (d.last_used_at IS NULL OR d.last_used_at < NOW() - INTERVAL '5 minutes') AS stale
      FROM device_tokens d
      JOIN users u ON u.id = d.user_id
      WHERE d.token_hash = $1 AND d.revoked_at IS NULL
      LIMIT 1
    `,
    [sha256Hex(token)],
  );
  const row = rows[0];
  if (!row) {
    return {};
  }
  if (row.stale) {
    // Only informational, so a failure must not fail the request.
    await db
      .query("UPDATE device_tokens SET last_used_at = NOW() WHERE id = $1", [row.device_id])
      .catch(() => undefined);
  }
  return { user: { ...toSessionUser(row), deviceId: row.device_id } };
}

export async function getOptionalSession(): Promise<OptionalSessionResult> {
  if (sessionProviderOverride !== null) {
    return sessionProviderOverride();
  }

  // Any bearer header means "not a browser": a bad token must never fall back to the cookie.
  const bearer = /^Bearer\s+(.*)$/i.exec((await headers()).get("authorization") ?? "");
  if (bearer) {
    const token = bearer[1] ?? "";
    return token.startsWith("pm_dev_") ? getDeviceSession(token) : {};
  }

  const { auth } = await import("@/auth");
  const session = await auth();
  if (!session) {
    return {};
  }

  const db = getDb();

  if (session.user?.id) {
    const result = await db.query<LiveUserRow>(
      `
        SELECT id, email, role, status
        FROM users
        WHERE id = $1
        LIMIT 1
      `,
      [session.user.id],
    );
    const row = result.rows[0];
    if (!row) {
      return {};
    }
    return { user: toSessionUser(row) };
  }

  if (
    session.pendingInvite?.needsInvite === true &&
    typeof session.pendingInvite.oauthSubject === "string" &&
    session.pendingInvite.oauthSubject.length > 0 &&
    typeof session.pendingInvite.email === "string" &&
    session.pendingInvite.email.length > 0
  ) {
    const normalizedEmail = session.pendingInvite.email.trim().toLowerCase();
    const existing = await db.query<LiveUserRow>(
      `
        SELECT id, email, role, status
        FROM users
        WHERE oauth_subject = $1
        LIMIT 1
      `,
      [session.pendingInvite.oauthSubject],
    );
    const row = existing.rows[0];
    if (row) {
      return { user: toSessionUser(row) };
    }

    return {
      pendingInvite: {
        oauthSubject: session.pendingInvite.oauthSubject,
        email: normalizedEmail,
        needsInvite: true,
      },
    };
  }

  return {};
}

export async function requireActiveUser(): Promise<SessionUser> {
  const { user } = await getOptionalSession();
  if (!user) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
  }
  if (user.status !== "active") {
    throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.");
  }
  return user;
}

/** For actions a paired device must not take, such as pairing another one. */
export async function requireWebSession(): Promise<SessionUser> {
  const user = await requireActiveUser();
  if (user.deviceId) {
    throw new AppError(403, "FORBIDDEN", "Sign in from a browser to do this.");
  }
  return user;
}

export async function requireDeviceSession(): Promise<SessionUser & { deviceId: string }> {
  const user = await requireActiveUser();
  if (!user.deviceId) {
    throw new AppError(403, "FORBIDDEN", "Only a paired device can do this.");
  }
  return { ...user, deviceId: user.deviceId };
}

export async function requireOwner(): Promise<SessionUser> {
  const user = await requireWebSession();
  if (user.role !== "owner") {
    throw new AppError(403, "FORBIDDEN", "Owner access is required.");
  }
  return user;
}

export async function requirePendingInviteSession(): Promise<PendingInviteSession> {
  const { pendingInvite } = await getOptionalSession();
  if (!pendingInvite) {
    throw new AppError(401, "UNAUTHORIZED", "A pending invite sign-in session is required.");
  }
  return pendingInvite;
}
