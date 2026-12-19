import { redirect } from "next/navigation";
import {
  getOptionalSession,
  requireOwner,
  type OptionalSessionResult,
  type SessionUser,
} from "@/lib/auth/session";
import { AppError } from "@/lib/http/errors";

/** Server-only page guards. Never rely on hidden links for authorization. */

export type MemberGuardResult =
  { kind: "active"; user: SessionUser } | { kind: "disabled"; user: SessionUser };

export async function guardMember(): Promise<MemberGuardResult> {
  const session: OptionalSessionResult = await getOptionalSession();
  if (!session.user) {
    redirect(session.pendingInvite ? "/onboarding" : "/sign-in");
  }
  if (session.user.status !== "active") {
    return { kind: "disabled", user: session.user };
  }
  return { kind: "active", user: session.user };
}

export type OwnerGuardResult =
  { kind: "owner"; user: SessionUser } | { kind: "forbidden" } | { kind: "disabled" };

/** Enforces `requireOwner()` on the server for every /owner route. */
export async function guardOwner(): Promise<OwnerGuardResult> {
  let outcome: OwnerGuardResult | "unauthenticated";
  try {
    const user = await requireOwner();
    outcome = { kind: "owner", user };
  } catch (error) {
    if (!(error instanceof AppError)) {
      throw error;
    }
    if (error.status === 401) {
      outcome = "unauthenticated";
    } else if (error.code === "ACCOUNT_DISABLED") {
      outcome = { kind: "disabled" };
    } else {
      outcome = { kind: "forbidden" };
    }
  }
  if (outcome === "unauthenticated") {
    redirect("/sign-in");
  }
  return outcome;
}
