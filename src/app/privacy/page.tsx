import Link from "next/link";
import { ArrowLeft, Eye, ShieldCheck, Trash2 } from "lucide-react";
import { getOptionalSession } from "@/lib/auth/session";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Privacy Notice",
};

const sections = [
  {
    title: "Owner inspection is an explicit product choice",
    body: [
      "Persistent Mail is operated by an individual owner for themselves and a small group of invited users. It is not private storage from the service operator.",
      "The owner can view all user accounts, active and deleted inboxes, and stored messages. Every owner read, list view, export, deletion, account status change, and invite action is written to the audit log with actor, action, target, and timestamp.",
    ],
  },
  {
    title: "What we store and what we never store",
    body: [
      "We store your sign-in identifier (Google OAuth subject and verified email), your generated inbox addresses, and incoming message metadata, headers, plain-text body, sanitized HTML body (capped at 64 KiB combined), heuristic OTP/link candidates, and attachment metadata (filename, MIME type, size).",
      "We never store attachment file bytes, raw invite codes (only hashes), Google passwords, or raw IP addresses in rate-limit buckets (identifiers are HMAC-hashed with a server secret).",
      "Message bodies, access tokens, invite codes, and secrets are excluded from audit events and application logs.",
    ],
  },
  {
    title: "Retention and automatic deletion",
    body: [
      "Active inbox addresses and retained messages have no time-based expiration. Each inbox retains the newest 100 messages; when the 101st message arrives, the oldest is evicted automatically.",
      "When you delete an inbox, its messages are removed and the address stays permanently reserved as a tombstone so it can never be reassigned to anyone else.",
      "Audit events are retained for 90 days. Invite codes expire after 7 days. Rate-limit buckets expire after 48 hours. Invite requests submitted on the landing page are scheduled for automatic deletion 30 days after submission, whether pending, approved, or declined.",
    ],
  },
  {
    title: "Invite requests and Turnstile",
    body: [
      "The public invite-request form collects one contact method (email or phone) and an optional short note solely so the owner can review your request and contact you out-of-band. It is protected by Cloudflare Turnstile bot verification and rate limits.",
      "Submitting a request does not guarantee access. The owner can delete your request earlier from the control panel.",
    ],
  },
  {
    title: "Untrusted email rendering",
    body: [
      "Incoming email HTML is sanitized on the server and rendered inside a sandboxed iframe without script, form, or same-origin permissions. Remote images and remote styles are blocked with no override toggle.",
      "SPF, DKIM, and DMARC results parsed from Cloudflare's header sequence are informational only and are never used to authorize access or trust links.",
    ],
  },
  {
    title: "Boundaries and non-guarantees",
    body: [
      "Persistent Mail is receive-only — there is no outbound sending, replying, forwarding, or automated invite delivery.",
      "It runs as a best-effort personal project on free-tier infrastructure with no uptime or delivery SLA and no guarantee that any third-party service accepts addresses on this domain. Do not use it for banking, government, medical, or primary account recovery.",
    ],
  },
];

export default async function PrivacyPage() {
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

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader user={sessionUser} signedIn={signedIn} />

      <main id="main" className="mx-auto w-full max-w-[840px] flex-1 px-4 py-12 sm:px-8">
        <div className="cairn-enter flex flex-col gap-4">
          <Link href="/" className={buttonClass("ghost", "sm", "w-fit")}>
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Back to home
          </Link>
          <h1 className="font-display text-[32px] leading-[38px] tracking-[-0.6px] text-ink sm:text-[40px] sm:leading-[46px]">
            Privacy notice
          </h1>
          <p className="text-[15px] leading-[24px] text-ink-muted">
            Plain-language summary of how Persistent Mail handles accounts, incoming email, invite
            requests, and operator access.
          </p>
        </div>

        <Notice tone="owner" title="Operator visibility disclosure" className="mt-6">
          The service owner can inspect every inbox and message. All owner access is recorded in the
          90-day audit log without storing message bodies or secrets.
        </Notice>

        <Notice tone="warning" title="Housekeeping schedule status" className="mt-4">
          Automatic deletion of 30-day invite requests, 90-day audit events, expired invite codes,
          expired nonces, and stale rate-limit buckets runs via a protected daily cleanup endpoint.
          Before live launch on Vercel Hobby, the owner verifies that the daily scheduled trigger is
          active and succeeding. Cleanup never deletes inbox messages.
        </Notice>

        <div className="mt-8 flex flex-col gap-5">
          {sections.map((section, index) => (
            <section
              key={section.title}
              className="cairn-enter rounded-[14px] bg-surface-lowest p-6 shadow-soft"
              style={{ animationDelay: `${index * 45}ms` }}
            >
              <h2 className="flex items-center gap-2 text-[18px] leading-[26px] font-semibold tracking-[-0.2px] text-ink">
                {index === 0 ? (
                  <Eye aria-hidden="true" className="h-4 w-4 text-secondary" />
                ) : index === 2 ? (
                  <Trash2 aria-hidden="true" className="h-4 w-4 text-primary" />
                ) : (
                  <ShieldCheck aria-hidden="true" className="h-4 w-4 text-primary" />
                )}
                {section.title}
              </h2>
              <div className="mt-3 flex flex-col gap-3 text-[14px] leading-[22px] text-ink-muted">
                {section.body.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
