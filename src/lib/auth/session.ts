import { getDb } from "@/lib/db/client";
import { AppError } from "@/lib/http/errors";

export type SessionUser = {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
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

export async function getOptionalSession(): Promise<OptionalSessionResult> {
  if (sessionProviderOverride !== null) {
    return sessionProviderOverride();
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

export async function requireOwner(): Promise<SessionUser> {
  const user = await requireActiveUser();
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
