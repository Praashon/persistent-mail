import Link from "next/link";
import { LogOut } from "lucide-react";
import type { SessionUser } from "@/lib/auth/session";
import { signOutAction } from "@/components/auth/actions";
import { SessionKeepalive } from "@/components/auth/session-keepalive";
import { BrandLink } from "@/components/brand";
import { buttonClass } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";

const navLink =
  "rounded-lg text-[13px] font-medium text-ink-muted transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary aria-[current=page]:text-primary aria-[current=page]:underline aria-[current=page]:underline-offset-4";

/**
 * Site header. The owner panel link renders only when the server-side session
 * confirms the owner role; every owner route still enforces it on the server.
 */
export function SiteHeader({
  user,
  signedIn = Boolean(user),
  wide = false,
  current,
}: {
  user?: SessionUser | null;
  signedIn?: boolean;
  wide?: boolean;
  current?: "privacy" | "owner";
}) {
  const isActive = user?.status === "active";
  const isOwner = isActive && user?.role === "owner";
  return (
    <header className="border-b bg-surface-lowest">
      {isActive ? <SessionKeepalive /> : null}
      <div
        className={`mx-auto flex h-16 items-center justify-between gap-3 px-4 sm:h-20 sm:px-8 ${wide ? "max-w-[1400px]" : "max-w-6xl"}`}
      >
        <BrandLink />
        <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-5">
          <Link
            href="/privacy"
            aria-current={current === "privacy" ? "page" : undefined}
            className={`${navLink} hidden sm:inline`}
          >
            Privacy
          </Link>
          {isOwner ? (
            <Link
              href="/owner"
              aria-current={current === "owner" ? "page" : undefined}
              className={`${navLink} hidden sm:inline`}
            >
              Owner
            </Link>
          ) : null}
          <ThemeToggle />
          {signedIn ? (
            <form action={signOutAction}>
              <button type="submit" className={buttonClass("tonal", "sm")}>
                <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="sr-only sm:not-sr-only">Sign out</span>
              </button>
            </form>
          ) : (
            <Link href="/sign-in" className={`${navLink} hidden sm:inline`}>
              Sign in
            </Link>
          )}
          <Link href="/inboxes" className={buttonClass("primary", "sm", "sm:h-9 sm:px-5")}>
            Open Inbox
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const links = [
    { href: "/privacy", label: "Privacy" },
    { href: "/sign-in", label: "Sign in" },
    { href: "/inboxes", label: "Inboxes" },
  ];
  return (
    <footer className="border-t bg-surface-low">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-8">
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] text-ink-muted">
          <span className="text-[14px] font-semibold text-ink">Persistent Mail</span>
          Private · Receive-only
        </p>
        <nav aria-label="Footer" className="flex gap-6">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className={navLink}>
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
