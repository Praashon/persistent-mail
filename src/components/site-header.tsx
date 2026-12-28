import Link from "next/link";
import { LogIn, LogOut, ShieldCheck } from "lucide-react";
import type { SessionUser } from "@/lib/auth/session";
import { signOutAction } from "@/components/auth/actions";
import { SessionKeepalive } from "@/components/auth/session-keepalive";
import { buttonClass } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export function CairnMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[10px] bg-surface-container shadow-teal ${className}`}
      aria-hidden="true"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <rect x="4" y="15" width="16" height="5" rx="2" fill="var(--pm-primary)" />
        <rect x="6.5" y="9.5" width="11" height="4.5" rx="2" fill="var(--pm-secondary)" />
        <rect x="9" y="4.5" width="6" height="4" rx="1.6" fill="var(--pm-warning)" />
      </svg>
    </span>
  );
}

const navLink =
  "rounded-[6px] px-3 py-2 text-[14px] font-semibold text-ink-muted transition-colors duration-150 hover:bg-surface-container hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/**
 * Site header. The owner panel link renders only when the server-side session
 * confirms the owner role; every owner route still enforces it on the server.
 */
export function SiteHeader({
  user,
  signedIn = Boolean(user),
  wide = false,
}: {
  user?: SessionUser | null;
  signedIn?: boolean;
  wide?: boolean;
}) {
  const isActive = user?.status === "active";
  const isOwner = isActive && user?.role === "owner";
  return (
    <header className="sticky top-0 z-40 w-full bg-surface-lowest/95 shadow-soft backdrop-blur-md">
      {isActive ? <SessionKeepalive /> : null}
      <div
        className={`mx-auto flex h-16 items-center justify-between gap-4 px-4 sm:px-8 ${wide ? "max-w-none" : "max-w-[1240px]"}`}
      >
        <Link
          href="/"
          className="group flex items-center gap-2 rounded-[6px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <CairnMark />
          <span className="font-display text-[19px] tracking-[-0.3px] text-ink">
            Persistent Mail
          </span>
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-1 sm:gap-2">
          {isActive ? (
            <Link href="/inboxes" className={`${navLink} hidden sm:inline-flex`}>
              Inboxes
            </Link>
          ) : null}
          {isOwner ? (
            <Link href="/owner" className={`${navLink} inline-flex items-center gap-1.5`}>
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-secondary" />
              Owner
            </Link>
          ) : null}
          <Link href="/privacy" className={`${navLink} hidden md:inline-flex`}>
            Privacy
          </Link>
          <ThemeToggle />
          {signedIn ? (
            <form action={signOutAction}>
              <button type="submit" className={buttonClass("tonal", "sm", "h-9")}>
                <LogOut aria-hidden="true" className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          ) : (
            <Link href="/sign-in" className={buttonClass("primary", "sm", "h-9")}>
              <LogIn aria-hidden="true" className="h-4 w-4" />
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="bg-surface-low">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-3 px-4 py-8 text-[13px] text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <p>
          Persistent Mail · private, personal, receive-only · best effort with no uptime or delivery
          SLA.
        </p>
        <div className="flex gap-4">
          <Link
            href="/privacy"
            className="rounded-[6px] font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Privacy notice
          </Link>
          <Link
            href="/sign-in"
            className="rounded-[6px] font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Sign in
          </Link>
        </div>
      </div>
    </footer>
  );
}
