import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock, Wrench } from "lucide-react";
import { getOptionalSession } from "@/lib/auth/session";
import { getEnv, isDevAuthBypassEnabled } from "@/lib/env";
import { signInWithDevCredentials, signInWithGoogle } from "@/components/auth/actions";
import { DEFAULT_SESSION_MAX_AGE_DAYS } from "@persistent-mail/shared";
import { BrandLink } from "@/components/brand";
import { Button, buttonClass, inputClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

/** Static allowlist so untrusted query parameters are never reflected into the page. */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  AccessDenied:
    "Sign-in was denied. Only the owner's verified Google account can sign in to this deployment.",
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

function readSignInConfig(): {
  sessionDays: number;
  enabled: boolean;
  ownerEmail: string;
  googleConfigured: boolean;
} {
  try {
    const env = getEnv();
    const googleConfigured =
      env.AUTH_GOOGLE_ID.trim().length > 0 && env.AUTH_GOOGLE_SECRET.trim().length > 0;
    const enabled = env.NODE_ENV === "development" && isDevAuthBypassEnabled(env);
    return {
      sessionDays: env.SESSION_MAX_AGE_DAYS,
      enabled,
      ownerEmail: env.OWNER_EMAIL,
      googleConfigured,
    };
  } catch {
    return {
      sessionDays: DEFAULT_SESSION_MAX_AGE_DAYS,
      enabled: false,
      ownerEmail: "owner@example.com",
      googleConfigured: false,
    };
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

  const params = await searchParams;
  const errorMessage = mapAuthError(params.error);
  const config = readSignInConfig();

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="flex h-16 items-center justify-between gap-3 border-b bg-surface-lowest px-4 sm:h-20 sm:px-8">
        <BrandLink />
        <Link href="/" className={buttonClass("tonal", "sm")}>
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          Back to home
        </Link>
      </header>

      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-10 sm:py-16"
      >
        <div className="pm-enter w-full max-w-[440px] rounded-[20px] border bg-surface-lowest p-6 shadow-lift sm:p-8">
          <div className="text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-container text-on-primary-container">
              <Lock aria-hidden="true" className="h-6 w-6" />
            </span>
            <h1 className="mt-4 font-display text-[26px] leading-[1.25] font-semibold tracking-[-0.4px] text-ink">
              Welcome back
            </h1>
            <p className="mt-2 text-[14px] leading-[22px] text-ink-muted">
              Sign in with your Google account to access your personal inboxes. Google OAuth is used
              for sign-in only — never your Gmail or contacts.
            </p>
          </div>

          {session.user?.status === "disabled" ? (
            <Notice tone="error" role="alert" title="Account disabled" className="mt-6">
              Your account has been disabled by the service owner.
            </Notice>
          ) : null}
          {errorMessage ? (
            <Notice tone="error" role="alert" title="Could not sign you in" className="mt-6">
              {errorMessage}
            </Notice>
          ) : null}

          <form action={signInWithGoogle} className="mt-6">
            <Button
              type="submit"
              variant="tonal"
              size="lg"
              className="w-full"
              disabled={!config.googleConfigured && !config.enabled}
            >
              <GoogleMark />
              Continue with Google
            </Button>
          </form>
          {!config.googleConfigured ? (
            <p className="mt-2 text-center text-[12px] leading-[18px] text-ink-muted">
              Google sign-in is not configured on this environment.
            </p>
          ) : null}

          <p className="mt-6 text-center text-[12px] leading-[18px] text-ink-muted">
            The owner can inspect every inbox and message. Owner panel access is recorded in an
            audit log.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-[12px]">
            <span className="font-medium text-ink-muted">
              Owner-only · {config.sessionDays}d session
            </span>
            <Link
              href="/privacy"
              className="rounded-lg text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
            >
              Read Privacy Notice
            </Link>
          </div>
        </div>

        {config.enabled ? (
          <section
            aria-labelledby="dev-sign-in"
            className="w-full max-w-[440px] rounded-[20px] border border-dashed bg-surface-low p-5"
          >
            <h2
              id="dev-sign-in"
              className="flex items-center gap-2 text-[13px] font-semibold text-secondary"
            >
              <Wrench aria-hidden="true" className="h-4 w-4" />
              Local development sign-in
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-ink-muted">
              Shown only with <code className="font-mono">DEV_AUTH_BYPASS=true</code>. Disabled in
              production.
            </p>
            <form action={signInWithDevCredentials} className="mt-3">
              <input type="hidden" name="email" value={config.ownerEmail} />
              <Button type="submit" variant="soft" size="md" className="w-full">
                <span className="truncate">Dev Owner ({config.ownerEmail})</span>
              </Button>
            </form>
            <form action={signInWithDevCredentials} className="mt-2 flex gap-2">
              <label htmlFor="dev-email" className="sr-only">
                Custom dev email
              </label>
              <input
                id="dev-email"
                name="email"
                type="email"
                required
                maxLength={254}
                placeholder="custom-dev@example.com"
                className={`${inputClass} min-w-0`}
              />
              <Button type="submit" variant="tonal" size="md" className="h-auto">
                Sign in
              </Button>
            </form>
          </section>
        ) : null}
      </main>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true" className="mr-2">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"
      />
    </svg>
  );
}
