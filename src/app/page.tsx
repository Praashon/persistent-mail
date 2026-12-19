import Link from "next/link";
import {
  ArrowRight,
  Clock,
  Eye,
  KeyRound,
  Lock,
  MailCheck,
  Paperclip,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_MAX_ACCOUNTS,
  DEFAULT_MAX_INBOXES_PER_ACCOUNT,
  DEFAULT_MAX_MESSAGES_PER_INBOX,
} from "@persistent-mail/shared";
import { getOptionalSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { InviteRequestForm } from "@/components/landing/invite-request-form";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { buttonClass } from "@/components/ui/button";
import { CharacterStage } from "@/components/ui/character-stage";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

function readDisplayConfig() {
  try {
    const env = getEnv();
    return {
      mailDomain: env.MAIL_DOMAIN,
      maxAccounts: env.MAX_ACCOUNTS,
      maxInboxesPerAccount: env.MAX_INBOXES_PER_ACCOUNT,
      maxMessagesPerInbox: env.MAX_MESSAGES_PER_INBOX,
    };
  } catch {
    return {
      mailDomain: "in.example.com",
      maxAccounts: DEFAULT_MAX_ACCOUNTS,
      maxInboxesPerAccount: DEFAULT_MAX_INBOXES_PER_ACCOUNT,
      maxMessagesPerInbox: DEFAULT_MAX_MESSAGES_PER_INBOX,
    };
  }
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

  const specs = [
    {
      label: "Address format",
      value: `128-bit lowercase Base32 (26 chars) @ ${config.mailDomain}`,
      tone: "text-primary",
    },
    {
      label: "Account & inbox caps",
      value: `${config.maxAccounts} accounts max · ${config.maxInboxesPerAccount} active inboxes per account`,
      tone: "text-secondary",
    },
    {
      label: "Time-based expiry",
      value: "None — active addresses and messages do not expire on a timer",
      tone: "text-primary",
    },
    {
      label: "Retention cap (FIFO)",
      value: `Newest ${config.maxMessagesPerInbox} messages per inbox (oldest evicted on #${config.maxMessagesPerInbox + 1})`,
      tone: "text-ink",
    },
    {
      label: "Deleted addresses",
      value: "Permanently reserved as tombstones — never reassigned",
      tone: "text-ink",
    },
    {
      label: "Sending & attachments",
      value: "Receive-only · attachment metadata only (no file contents stored)",
      tone: "text-ink",
    },
    {
      label: "Operator access",
      value: "Owner can inspect all messages (audit-logged)",
      tone: "text-secondary",
    },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader user={sessionUser} signedIn={signedIn} />

      <main id="main" className="flex-1">
        {/* Hero */}
        <section className="w-full bg-surface-lowest">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-10 px-4 py-14 sm:px-8 md:py-20 lg:grid-cols-12">
            <div className="cairn-enter flex flex-col items-start gap-6 lg:col-span-7">
              <span className="inline-flex items-center gap-2 rounded-[6px] bg-surface-container px-3 py-1.5 font-mono text-[12px] font-medium tracking-[0.2px] text-primary">
                <MailCheck aria-hidden="true" className="h-3.5 w-3.5" />
                Private · Invite-only · Receive-only
              </span>

              <h1 className="font-display text-[36px] leading-[42px] tracking-[-0.8px] text-ink sm:text-[52px] sm:leading-[58px] lg:text-[64px] lg:leading-[68px] lg:tracking-[-1.5px]">
                Alias inboxes built to stay put.
              </h1>

              <p className="max-w-[580px] text-[16px] leading-[26px] text-ink-muted">
                Persistent Mail is a small, private, receive-only email alias inbox for the owner
                and invited users. Generate random 26-character Base32 addresses on{" "}
                <span className="font-mono text-[14px] text-ink">{config.mailDomain}</span>, keep
                them across devices with no time-based expiry, and read incoming mail in a
                locked-down sandbox.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <a href="#request-invite" className={buttonClass("primary", "lg")}>
                  Request an invite
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </a>
                <Link
                  href={sessionUser?.status === "active" ? "/inboxes" : "/sign-in"}
                  className={buttonClass("tonal", "lg")}
                >
                  {sessionUser?.status === "active" ? "Open your inboxes" : "Sign in with Google"}
                </Link>
              </div>

              <Notice
                tone="info"
                title="Transparency before you request access"
                className="w-full max-w-[580px]"
              >
                The service owner can inspect every account, inbox, and message. That access is
                disclosed during onboarding and recorded in an audit log. Read the{" "}
                <Link href="/privacy" className="font-semibold text-primary underline">
                  privacy notice
                </Link>{" "}
                before signing up.
              </Notice>
            </div>

            <div className="cairn-enter lg:col-span-5" style={{ animationDelay: "120ms" }}>
              <CharacterStage
                name="courier"
                alt="3D courier character holding a colorful incoming envelope"
                size={340}
                priority
                tone="teal"
                className="mx-auto aspect-square w-full max-w-[380px]"
              />
            </div>
          </div>
        </section>

        {/* How it works — 3D character showcase */}
        <section className="w-full bg-surface-low">
          <div className="mx-auto max-w-[1240px] px-4 py-16 sm:px-8">
            <div className="mb-10 max-w-[640px]">
              <p className="text-[12px] font-semibold tracking-[0.6px] text-secondary uppercase">
                How it works
              </p>
              <h2 className="mt-2 font-display text-[28px] leading-[34px] tracking-[-0.4px] text-ink sm:text-[40px] sm:leading-[46px] sm:tracking-[-0.8px]">
                Honest boundaries, zero surprises.
              </h2>
              <p className="mt-3 text-[15px] leading-[24px] text-ink-muted">
                This is a best-effort personal project with strict caps — not an unlimited public
                service, and not built to evade website email restrictions.
              </p>
            </div>

            <div className="cairn-scene grid grid-cols-1 gap-6 md:grid-cols-3">
              <article
                className="cairn-card cairn-enter flex h-full flex-col gap-4 rounded-[14px] bg-surface-lowest p-6 shadow-teal"
                style={{ animationDelay: "0ms" }}
              >
                <CharacterStage
                  name="retention-bot"
                  alt="3D robot character representing FIFO message retention"
                  size={156}
                  tone="neutral"
                  floatDelay="0.4s"
                  className="h-44 w-full"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] tracking-[0.4px] text-primary uppercase">
                    Retention
                  </span>
                  <Clock aria-hidden="true" className="h-4 w-4 text-primary" />
                </div>
                <h3 className="text-[18px] leading-[26px] font-semibold tracking-[-0.2px] text-ink">
                  No time expiry, 100-message FIFO
                </h3>
                <p className="text-[14px] leading-[22px] text-ink-muted">
                  Active addresses and retained messages never expire on a timer. Each inbox keeps
                  the newest {config.maxMessagesPerInbox} messages; when #
                  {config.maxMessagesPerInbox + 1} arrives, the oldest is evicted automatically.
                </p>
              </article>

              <article
                className="cairn-card cairn-enter flex h-full flex-col gap-4 rounded-[14px] bg-surface-lowest p-6 shadow-violet"
                style={{ animationDelay: "100ms" }}
              >
                <CharacterStage
                  name="shield-guardian"
                  alt="3D guardian character holding a protective shield"
                  size={156}
                  tone="neutral"
                  floatDelay="1.2s"
                  className="h-44 w-full"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] tracking-[0.4px] text-secondary uppercase">
                    Rendering
                  </span>
                  <ShieldCheck aria-hidden="true" className="h-4 w-4 text-secondary" />
                </div>
                <h3 className="text-[18px] leading-[26px] font-semibold tracking-[-0.2px] text-ink">
                  Untrusted HTML locked in a sandbox
                </h3>
                <p className="text-[14px] leading-[22px] text-ink-muted">
                  Scripts, forms, remote images, remote styles, and active content are stripped on
                  the server and rendered inside a sandboxed iframe with no script or same-origin
                  privileges.
                </p>
              </article>

              <article
                className="cairn-card cairn-enter flex h-full flex-col gap-4 rounded-[14px] bg-surface-lowest p-6 shadow-lift"
                style={{ animationDelay: "200ms" }}
              >
                <CharacterStage
                  name="key-keeper"
                  alt="3D character holding an invite key and envelope"
                  size={156}
                  tone="neutral"
                  floatDelay="2.0s"
                  className="h-44 w-full"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] tracking-[0.4px] text-ink-muted uppercase">
                    Access
                  </span>
                  <KeyRound aria-hidden="true" className="h-4 w-4 text-primary" />
                </div>
                <h3 className="text-[18px] leading-[26px] font-semibold tracking-[-0.2px] text-ink">
                  Invite-only with Google sign-in
                </h3>
                <p className="text-[14px] leading-[22px] text-ink-muted">
                  Capped at {config.maxAccounts} accounts total. Google OAuth is only for signing
                  into this app — it never issues a Gmail mailbox. Invite codes are single-use and
                  expire after 7 days.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Operating specs & non-promises */}
        <section id="limits" className="w-full bg-surface-lowest">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-start gap-10 px-4 py-16 sm:px-8 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-5">
              <p className="text-[12px] font-semibold tracking-[0.6px] text-primary uppercase">
                Specs &amp; limits
              </p>
              <h2 className="font-display text-[28px] leading-[34px] tracking-[-0.4px] text-ink sm:text-[40px] sm:leading-[46px] sm:tracking-[-0.8px]">
                Small by design.
              </h2>
              <p className="text-[15px] leading-[24px] text-ink-muted">
                This app runs on free-tier infrastructure as a best-effort personal project. Storage
                and rate limits pause new creation before database capacity is exhausted.
              </p>

              <div className="mt-2 flex flex-col gap-3 rounded-[14px] bg-surface-container p-5">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <ShieldAlert aria-hidden="true" className="h-4 w-4 text-error" />
                  What Persistent Mail does NOT promise
                </p>
                <ul className="flex flex-col gap-2 text-[13px] leading-[19px] text-ink-muted">
                  <li className="flex items-start gap-2">
                    <Lock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>Not for banking, government, medical, or primary account recovery.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Eye aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Not private from the operator — the owner can inspect all messages
                      (audit-logged).
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Paperclip aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      No attachment file storage, no outbound sending, replying, or forwarding.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Trash2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      No uptime or delivery SLA, and no guarantee that X/Twitter or any other third
                      party accepts addresses on {config.mailDomain}.
                    </span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 lg:col-span-7">
              {specs.map((item, index) => (
                <div
                  key={item.label}
                  className="cairn-card cairn-enter flex flex-col justify-between gap-1 rounded-[10px] bg-surface-low px-5 py-4 shadow-soft sm:flex-row sm:items-center sm:gap-4"
                  style={{ animationDelay: `${index * 45}ms` }}
                >
                  <span className="text-[14px] font-semibold text-ink">{item.label}</span>
                  <span className={`font-mono text-[13px] sm:text-right ${item.tone}`}>
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Request an invite */}
        <section id="request-invite" className="w-full bg-surface-low">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-start gap-10 px-4 py-16 sm:px-8 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-5">
              <p className="text-[12px] font-semibold tracking-[0.6px] text-secondary uppercase">
                Invite request
              </p>
              <h2 className="font-display text-[28px] leading-[34px] tracking-[-0.4px] text-ink sm:text-[40px] sm:leading-[46px] sm:tracking-[-0.8px]">
                Request an invite
              </h2>
              <p className="text-[15px] leading-[24px] text-ink-muted">
                If you know the owner and want an account, leave one contact method and an optional
                short note. The app never emails or texts invite codes automatically — if approved,
                the owner shares a single-use code with you out-of-band.
              </p>
              <p className="text-[13px] leading-[19px] text-ink-muted">
                Requests are capped at 3 per day per hashed client identifier and deleted
                automatically 30 days after submission. Submitting a request does not guarantee
                access.
              </p>
            </div>
            <div className="lg:col-span-7">
              <InviteRequestForm />
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
