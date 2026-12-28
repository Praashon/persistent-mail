import Link from "next/link";
import { Mail, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import {
  DEFAULT_MAX_INBOXES_PER_ACCOUNT,
  DEFAULT_MAX_MESSAGES_PER_INBOX,
} from "@persistent-mail/shared";
import { getOptionalSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { buttonClass } from "@/components/ui/button";

export const dynamic = "force-dynamic";

function readDisplayConfig() {
  try {
    const env = getEnv();
    return {
      mailDomain: env.MAIL_DOMAIN,
      maxInboxes: env.MAX_INBOXES_PER_ACCOUNT,
      maxMessages: env.MAX_MESSAGES_PER_INBOX,
    };
  } catch {
    return {
      mailDomain: "in.example.com",
      maxInboxes: DEFAULT_MAX_INBOXES_PER_ACCOUNT,
      maxMessages: DEFAULT_MAX_MESSAGES_PER_INBOX,
    };
  }
}

function Feature({
  title,
  accent,
  children,
}: {
  title: string;
  accent: string;
  children: ReactNode;
}) {
  return (
    <div className={`border-t-2 pt-6 ${accent}`}>
      <h3 className="text-[16px] font-semibold text-ink">{title}</h3>
      <p className="mt-2 max-w-[60ch] text-[14px] leading-[22px] text-ink-muted">{children}</p>
    </div>
  );
}

export default async function LandingPage() {
  let sessionUser = null;
  let signedIn = false;
  try {
    const session = await getOptionalSession();
    sessionUser = session.user ?? null;
    signedIn = Boolean(session.user || session.pendingInvite);
  } catch {
    sessionUser = null;
    signedIn = false;
  }

  const config = readDisplayConfig();
  const isActive = sessionUser?.status === "active";
  const handle = "font-mono text-[13px] font-medium text-primary";

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader user={sessionUser} signedIn={signedIn} />

      <main id="main" className="flex-1">
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-8 sm:py-16 lg:grid-cols-12">
          <div className="pm-enter flex flex-col items-start gap-6 lg:col-span-7">
            <p className="inline-flex items-center gap-2 rounded-full bg-primary-container px-4 py-1 text-[12px] font-medium text-on-primary-container">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
              Private · Personal · Receive-only
            </p>
            <h1 className="max-w-[12ch] font-display text-[40px] leading-[1.12] font-semibold tracking-[-1px] text-ink sm:max-w-[14ch] sm:text-[54px]">
              Private mail that feels like home.
            </h1>
            <p className="max-w-[60ch] text-[16px] leading-[26px] text-ink-muted">
              Give each site its own address and read what arrives in one calm place. A personal,
              receive-only inbox that only its owner can open.
            </p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link
                href={isActive ? "/inboxes" : "/sign-in"}
                className={buttonClass("primary", "lg")}
              >
                <Mail aria-hidden="true" className="h-4 w-4" />
                {isActive ? "Open Inbox" : "Sign in with Google"}
              </Link>
              <Link
                href="/privacy"
                className="rounded-lg text-[14px] font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
              >
                Read Privacy Notice
              </Link>
            </div>
          </div>

          {/* Static illustration, announced as one image so nothing in it reads as live data. */}
          <div
            role="img"
            aria-label="Example: the address github with one message from GitHub Security"
            className="overflow-hidden rounded-3xl border bg-surface-lowest shadow-lift lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-3 bg-primary px-6 py-4 text-on-primary dark:bg-primary-container dark:text-on-primary-container">
              <span className="flex items-center gap-2 text-[14px] font-semibold">
                <ShieldCheck className="h-4 w-4" />
                Persistent Mail
              </span>
              <span className="rounded-full bg-primary-container px-3 py-0.5 text-[12px] font-medium text-on-primary-container dark:bg-primary dark:text-on-primary">
                Active
              </span>
            </div>
            <div className="flex flex-col gap-6 p-6">
              <div>
                <p className="text-[12px] font-medium text-ink-muted">Example address</p>
                <div className="mt-1.5 flex items-stretch gap-2">
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border bg-surface-low px-4 py-2">
                    <span className={handle}>github</span>
                    <span className="truncate font-mono text-[12px] text-ink-muted">
                      @{config.mailDomain}
                    </span>
                  </span>
                  <span className="flex items-center rounded-xl bg-primary-container px-4 text-[13px] font-medium text-on-primary-container">
                    Random
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-2 border-t pt-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-ink">GitHub Security</span>
                  <span className="text-[12px] font-medium text-primary">SPF · DKIM Pass</span>
                </div>
                <p className="text-[13px] text-ink-muted">[GitHub] Your verification code</p>
                <div className="flex items-center justify-between gap-3 pt-1 text-[12px] font-medium">
                  <span className="text-ink-muted">Inbox: 14 / {config.maxMessages}</span>
                  <span className="text-primary">{config.maxMessages}-msg FIFO</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t bg-surface-low">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-8 sm:py-16">
            <h2 className="max-w-[18ch] font-display text-[28px] leading-[1.2] font-semibold tracking-[-0.6px] text-ink sm:text-[36px]">
              Crafted for calm focus and total control.
            </h2>
            <p className="mt-3 text-[16px] leading-[26px] text-ink-muted">
              What it does, and what it deliberately leaves out.
            </p>
            <div className="mt-10 grid gap-x-8 gap-y-10 md:grid-cols-2">
              <Feature title="Custom or Random Addresses" accent="border-primary">
                Name an address like <span className={handle}>shop</span> or{" "}
                <span className={handle}>github</span>, or generate a random one. Keep up to{" "}
                {config.maxInboxes} active. They never expire on a timer, and a deleted address is
                never reused.
              </Feature>
              <Feature title="Minimal & Security Modes" accent="border-secondary">
                Read without distractions, or keep SPF, DKIM, and DMARC results open on every
                message. The results are informational only.
              </Feature>
              <Feature title="Export JSON & Markdown" accent="border-primary">
                Download an inbox and its messages whenever you want a copy. Attachments are listed
                by name, type, and size; their contents are never stored.
              </Feature>
              <Feature title="Sandboxed & Receive-Only" accent="border-secondary">
                Scripts, forms, remote images, and remote styles in emails are blocked. The app
                cannot send, reply, or forward.
              </Feature>
            </div>
            <p className="mt-12 max-w-[80ch] text-[13px] leading-[20px] text-ink-muted">
              This is a best-effort personal project with no uptime or delivery guarantee, and other
              sites may refuse these addresses. Do not use it for banking, government, or account
              recovery.
            </p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
