import Link from "next/link";
import { redirect } from "next/navigation";
import { KeyRound, ShieldAlert, Wrench } from "lucide-react";
import { getOptionalSession } from "@/lib/auth/session";
import { getEnv, isDevAuthBypassEnabled } from "@/lib/env";
import { signInWithDevCredentials, signInWithGoogle } from "@/components/auth/actions";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { Button, inputClass, labelClass } from "@/components/ui/button";
import { CharacterStage } from "@/components/ui/character-stage";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

/** Static allowlist so untrusted query parameters are never reflected into the page. */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  AccessDenied:
    "Sign-in was denied. Confirm your Google account has a verified email address and is not disabled.",
  AccountNotLinked: "This email address is already linked to a different identity record.",
  CallbackRouteError: "The authentication callback failed. Please try signing in again.",
  Configuration: "Sign-in is not configured properly on this deployment.",
  CredentialsSignin: "Enter a valid email address for local development sign-in.",
  OAuthAccountNotLinked: "This account could not be linked to an existing user.",
  OAuthCallbackError: "Google sign-in could not be completed. Please try again.",
  OAuthCreateAccount: "Your account could not be created at this time.",
  OAuthSignin: "Could not start Google sign-in. Please try again.",
  SessionRequired: "Please sign in to continue.",
  Verification: "Verification failed. Please try again.",
};

function mapAuthError(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    return null;
  }
  return AUTH_ERROR_MESSAGES[value] ?? "Sign-in failed. Please try again.";
}

function readDevBypassConfig(): {
  enabled: boolean;
  ownerEmail: string;
  googleConfigured: boolean;
} {
  try {
    const env = getEnv();
    const googleConfigured =
      env.AUTH_GOOGLE_ID.trim().length > 0 && env.AUTH_GOOGLE_SECRET.trim().length > 0;
    const enabled = env.NODE_ENV === "development" && isDevAuthBypassEnabled(env);
    return { enabled, ownerEmail: env.OWNER_EMAIL, googleConfigured };
  } catch {
    return { enabled: false, ownerEmail: "owner@example.com", googleConfigured: false };
  }
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const session = await getOptionalSession();
  if (session.user?.status === "active") {
    redirect("/inboxes");
  }
  if (session.pendingInvite) {
    redirect("/onboarding");
  }

  const params = await searchParams;
  const errorMessage = mapAuthError(params.error);
  const devConfig = readDevBypassConfig();

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader />

      <main
        id="main"
        className="mx-auto flex w-full max-w-[1040px] flex-1 items-center px-4 py-12 sm:px-8"
      >
        <div className="grid w-full grid-cols-1 items-center gap-8 rounded-[20px] bg-surface-low p-6 shadow-lift sm:p-10 lg:grid-cols-12">
          <div className="cairn-enter flex flex-col items-center gap-4 text-center lg:col-span-5">
            <CharacterStage
              name="vault-keeper"
              alt="3D vault keeper character beside a padlock and envelope"
              size={280}
              priority
              tone="violet"
              className="aspect-square w-full max-w-[300px]"
            />
            <p className="max-w-[300px] text-[13px] leading-[19px] text-ink-muted">
              Google OAuth is used strictly for signing into Persistent Mail. It does not create a
              Gmail mailbox or send mail from your Google account.
            </p>
          </div>

          <div
            className="cairn-enter flex flex-col gap-5 lg:col-span-7"
            style={{ animationDelay: "90ms" }}
          >
            <div>
              <p className="text-[12px] font-semibold tracking-[0.6px] text-primary uppercase">
                Invite-only access
              </p>
              <h1 className="mt-1 font-display text-[32px] leading-[38px] tracking-[-0.6px] text-ink">
                Sign in to Persistent Mail
              </h1>
              <p className="mt-2 text-[14px] leading-[22px] text-ink-muted">
                Existing members and the owner go straight to their inboxes. New users with an
                invite code complete onboarding after authenticating with Google.
              </p>
            </div>

            {session.user?.status === "disabled" ? (
              <Notice tone="error" role="alert" title="Account disabled">
                Your account has been disabled by the service owner.
              </Notice>
            ) : null}

            {errorMessage ? (
              <Notice tone="error" role="alert" title="Could not sign you in">
                {errorMessage}
              </Notice>
            ) : null}

            <div className="flex flex-col gap-3 rounded-[14px] bg-surface-lowest p-6 shadow-soft">
              <form action={signInWithGoogle}>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={!devConfig.googleConfigured && !devConfig.enabled}
                >
                  <KeyRound aria-hidden="true" className="h-4 w-4" />
                  Continue with Google
                </Button>
              </form>

              {!devConfig.googleConfigured ? (
                <p className="text-[12px] leading-[18px] text-ink-muted">
                  Google OAuth credentials are not configured on this local environment.
                </p>
              ) : null}

              <Notice tone="warning" title="Owner inspection disclosure">
                <span className="flex items-start gap-2">
                  <ShieldAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    The service owner can inspect every inbox and message. Owner reads, exports, and
                    deletions are recorded in the audit log. See the{" "}
                    <Link href="/privacy" className="font-semibold underline">
                      privacy notice
                    </Link>
                    .
                  </span>
                </span>
              </Notice>
            </div>

            {devConfig.enabled ? (
              <div className="flex flex-col gap-3 rounded-[14px] bg-surface-container p-5 shadow-soft">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-secondary">
                  <Wrench aria-hidden="true" className="h-4 w-4" />
                  Local development sign-in (disabled in production)
                </div>
                <p className="text-[12px] leading-[18px] text-ink-muted">
                  Active only because <code className="font-mono">NODE_ENV=development</code> and{" "}
                  <code className="font-mono">DEV_AUTH_BYPASS=true</code>.
                </p>
                <div className="flex flex-wrap gap-2">
                  <form action={signInWithDevCredentials}>
                    <input type="hidden" name="email" value={devConfig.ownerEmail} />
                    <Button type="submit" variant="secondary" size="sm">
                      Dev Owner ({devConfig.ownerEmail})
                    </Button>
                  </form>
                  <form action={signInWithDevCredentials}>
                    <input type="hidden" name="email" value="member@example.com" />
                    <Button type="submit" variant="tonal" size="sm">
                      Dev Member / Pending Invite
                    </Button>
                  </form>
                </div>
                <form action={signInWithDevCredentials} className="flex flex-col gap-2 sm:flex-row">
                  <label htmlFor="dev-email" className={`${labelClass} sr-only`}>
                    Custom dev email
                  </label>
                  <input
                    id="dev-email"
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    placeholder="custom-dev@example.com"
                    className={inputClass}
                  />
                  <Button type="submit" variant="tonal" size="md">
                    Sign in
                  </Button>
                </form>
              </div>
            ) : null}

            <p className="text-[13px] text-ink-muted">
              Need an invite?{" "}
              <Link
                href="/#request-invite"
                className="font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Request access on the home page
              </Link>
              .
            </p>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
