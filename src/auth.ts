import { getDb } from "@/lib/db/client";
import { getEnv, isDevAuthBypassEnabled } from "@/lib/env";
import { resolveOAuthIdentity } from "@/lib/services/invites";
import NextAuth, { type DefaultSession } from "next-auth";
import "next-auth/jwt";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { z } from "zod";

declare module "next-auth" {
  interface Session {
    user: {
      id?: string;
      role?: "owner" | "member";
      status?: "active" | "disabled";
    } & DefaultSession["user"];
    needsInvite?: boolean;
    pendingInvite?: {
      oauthSubject: string;
      email: string;
      needsInvite: true;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId?: string;
    role?: "owner" | "member";
    status?: "active" | "disabled";
    needsInvite?: boolean;
    oauthSubject?: string;
    oauthProvider?: string;
  }
}

interface LiveUserLookupRow extends Record<string, unknown> {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "active" | "disabled";
}

const devCredentialsSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLowerCase()),
});

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const env = getEnv();
  const isProduction = env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  const allowDevBypass = env.NODE_ENV === "development" && isDevAuthBypassEnabled(env);

  const providers: Provider[] = [];

  if (env.AUTH_GOOGLE_ID.trim().length > 0 && env.AUTH_GOOGLE_SECRET.trim().length > 0) {
    providers.push(
      Google({
        clientId: env.AUTH_GOOGLE_ID,
        clientSecret: env.AUTH_GOOGLE_SECRET,
      }),
    );
  }

  if (allowDevBypass) {
    providers.push(
      Credentials({
        id: "dev-credentials",
        name: "Development Sign-In",
        credentials: {
          email: { label: "Email", type: "email" },
        },
        async authorize(credentials) {
          if (env.NODE_ENV !== "development" || !isDevAuthBypassEnabled(env)) {
            return null;
          }
          const parsed = devCredentialsSchema.safeParse(credentials);
          if (!parsed.success) {
            return null;
          }
          const email = parsed.data.email;
          return {
            id: `dev:${email}`,
            email,
            name: email,
          };
        },
      }),
    );
  }

  return {
    secret: env.AUTH_SECRET,
    trustHost: true,
    providers,
    session: {
      strategy: "jwt",
      maxAge: env.SESSION_MAX_AGE_DAYS * 24 * 60 * 60,
    },
    cookies: {
      sessionToken: {
        name: isProduction ? "__Secure-authjs.session-token" : "authjs.session-token",
        options: {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          secure: isProduction,
        },
      },
    },
    pages: {
      signIn: "/sign-in",
      error: "/sign-in",
    },
    callbacks: {
      async signIn({ account, profile, user }) {
        if (account?.provider === "google") {
          const oauthSubject = account.providerAccountId?.trim() ?? "";
          const email = typeof profile?.email === "string" ? profile.email : "";
          const emailVerified = profile?.email_verified;
          if (!oauthSubject || !email || emailVerified !== true) {
            return false;
          }

          const resolved = await resolveOAuthIdentity(getDb(), env, {
            oauthProvider: "google",
            oauthSubject,
            email,
            emailVerified,
          });
          if (resolved.status === "rejected") {
            console.warn(
              JSON.stringify({
                event: "auth_signin_rejected",
                provider: account.provider,
                reason: resolved.reason,
              }),
            );
            return false;
          }
          return true;
        }

        if (account?.provider === "dev-credentials" && allowDevBypass) {
          const oauthSubject = typeof user?.id === "string" ? user.id.trim() : "";
          const email = typeof user?.email === "string" ? user.email : "";
          if (!oauthSubject || !email) {
            return false;
          }

          const resolved = await resolveOAuthIdentity(getDb(), env, {
            oauthProvider: "dev",
            oauthSubject,
            email,
            emailVerified: true,
          });
          if (resolved.status === "rejected") {
            console.warn(
              JSON.stringify({
                event: "auth_signin_rejected",
                provider: account.provider,
                reason: resolved.reason,
              }),
            );
            return false;
          }
          return true;
        }

        return false;
      },

      async jwt({ token, account, profile, user }) {
        if (account) {
          const oauthProvider = account.provider === "dev-credentials" ? "dev" : account.provider;
          const oauthSubject =
            account.provider === "dev-credentials"
              ? typeof user?.id === "string"
                ? user.id.trim()
                : ""
              : (account.providerAccountId?.trim() ?? "");
          const email =
            account.provider === "dev-credentials"
              ? typeof user?.email === "string"
                ? user.email
                : ""
              : typeof profile?.email === "string"
                ? profile.email
                : "";
          const emailVerified =
            account.provider === "dev-credentials" ? true : profile?.email_verified;

          const resolved = await resolveOAuthIdentity(getDb(), env, {
            oauthProvider,
            oauthSubject,
            email,
            emailVerified,
          });

          if (resolved.status === "active") {
            token.userId = resolved.user.id;
            token.email = resolved.user.email;
            token.role = resolved.user.role;
            token.status = resolved.user.status;
            token.needsInvite = false;
            token.oauthSubject = oauthSubject;
            token.oauthProvider = oauthProvider;
          } else {
            delete token.userId;
            delete token.role;
            delete token.oauthSubject;
            token.status = "disabled";
            token.needsInvite = false;
          }

          return token;
        }

        const db = getDb();
        if (typeof token.userId === "string" && token.userId.length > 0) {
          let row: LiveUserLookupRow | undefined;
          try {
            const result = await db.query<LiveUserLookupRow>(
              `
                SELECT id, email, role, status
                FROM users
                WHERE id = $1
                LIMIT 1
              `,
              [token.userId],
            );
            row = result.rows[0];
          } catch {
            // Auth.js deletes the session cookie if this callback throws, so a brief DB outage
            // would sign the owner out. Access checks re-read the user row on every request.
            return token;
          }
          if (row) {
            token.email = row.email;
            token.role = row.role;
            token.status = row.status;
            token.needsInvite = false;
          } else {
            delete token.userId;
            delete token.role;
            token.status = "disabled";
            token.needsInvite = false;
          }
        } else if (
          token.needsInvite === true &&
          typeof token.oauthSubject === "string" &&
          token.oauthSubject.length > 0
        ) {
          const result = await db.query<LiveUserLookupRow>(
            `
              SELECT id, email, role, status
              FROM users
              WHERE oauth_subject = $1
              LIMIT 1
            `,
            [token.oauthSubject],
          );
          const row = result.rows[0];
          if (row) {
            token.userId = row.id;
            token.email = row.email;
            token.role = row.role;
            token.status = row.status;
            token.needsInvite = false;
          }
        }

        return token;
      },

      async session({ session, token }) {
        if (
          typeof token.userId === "string" &&
          (token.role === "owner" || token.role === "member") &&
          (token.status === "active" || token.status === "disabled")
        ) {
          session.user = {
            ...session.user,
            id: token.userId,
            email: typeof token.email === "string" ? token.email : (session.user?.email ?? ""),
            role: token.role,
            status: token.status,
          };
          session.needsInvite = false;
          delete session.pendingInvite;
        } else if (
          token.needsInvite === true &&
          typeof token.oauthSubject === "string" &&
          typeof token.email === "string"
        ) {
          session.user = {
            ...session.user,
            id: "",
            email: token.email,
          };
          delete session.user.role;
          delete session.user.status;
          session.needsInvite = true;
          session.pendingInvite = {
            oauthSubject: token.oauthSubject,
            email: token.email,
            needsInvite: true,
          };
        }

        return session;
      },
    },
  };
});
