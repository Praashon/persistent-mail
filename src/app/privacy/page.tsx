import Link from "next/link";
import { Archive, KeyRound, ScrollText, ShieldCheck } from "lucide-react";
import { getOptionalSession } from "@/lib/auth/session";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { buttonClass } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Privacy Notice",
};

const mint = "bg-primary-container text-on-primary-container";
const amber = "bg-secondary-container text-on-secondary-container";

const guarantees = [
  {
    icon: ScrollText,
    tint: mint,
    title: "Owner-Only Access & Audit Log",
    body: "Only the owner's Google account can sign in. The owner can inspect every inbox and message. Views, exports, and deletions made through the owner panel are written to an audit log.",
    detail: "Audit log kept 90 days · no message bodies or secrets",
  },
  {
    icon: Archive,
    tint: amber,
    title: "100-Message FIFO Cap & Permanent Tombstones",
    body: "Each inbox keeps its newest 100 messages, and the next one removes the oldest. Nothing expires on a timer. Deleting is immediate: there is no trash, and a deleted address is reserved for good.",
    detail: "Up to 64 KiB of text per message · attachment files never stored",
  },
  {
    icon: ShieldCheck,
    tint: amber,
    title: "Sandboxed HTML & Zero Remote Tracking",
    body: "Email HTML is cleaned on the server and shown in a locked frame. Remote images and styles are blocked, so opening a message cannot load a tracking pixel. Links are left as sent, so following one can still identify you.",
    detail: "No scripts, forms, remote images, or remote styles",
  },
  {
    icon: KeyRound,
    tint: mint,
    title: "Minimal Google Sign-In Scope",
    body: "Google is used only to confirm who you are. The app asks for your basic profile and email address, and never for Gmail, Drive, or Contacts.",
    detail: "OAuth scopes: openid, profile, email",
  },
];

const finePrint = [
  {
    title: "What is stored",
    body: "Your Google account ID and email, your addresses, and each message's sender, subject, headers, text, cleaned HTML, possible codes and links, and attachment names, types, and sizes. For each device with background notifications on, its push address and keys. For each paired phone, its name, push address, and when it was last used. The app does not store raw IP addresses.",
  },
  {
    title: "Background notifications",
    body: 'Off until you turn them on for a device. They travel through your browser maker\'s push service (Google, Mozilla, Apple, or Microsoft), encrypted so that only your device can read the sender and subject. Hide details replaces both with "New email" before anything is sent. Signing out turns them off on that device.',
  },
  {
    title: "Android app",
    body: 'A phone you pair can read and delete your mail until you revoke it, even after you sign out of the browser. Its notifications travel through Google\'s Firebase service, which can read the sender and subject. Turn on Hide details to send only "New email".',
  },
  {
    title: "What is cleaned up",
    body: "A daily job removes audit entries after 90 days and rate-limit records after 48 hours. It also removes used or expired pairing codes after a day and revoked phones after 30 days. It never deletes messages. Sign-in lasts 180 days by default and renews while you use the app.",
  },
  {
    title: "What is not promised",
    body: "This is a best-effort personal project with no uptime or delivery guarantee, and other sites may refuse its addresses. Do not use it for banking, government, medical, or account recovery mail. SPF, DKIM, and DMARC results are informational only.",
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
  const isActive = sessionUser?.status === "active";

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader user={sessionUser} signedIn={signedIn} current="privacy" />

      <main
        id="main"
        className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-12 px-4 py-14 sm:px-8 sm:py-16"
      >
        <div className="pm-enter flex flex-col items-start gap-4">
          <p className="rounded-full bg-primary-container px-4 py-1 text-[12px] font-medium text-on-primary-container">
            Private · Owner-only
          </p>
          <h1 className="max-w-[16ch] font-display text-[38px] leading-[1.12] font-semibold tracking-[-1px] text-ink sm:text-[54px]">
            Privacy that&apos;s built into the walls.
          </h1>
          <p className="max-w-[62ch] text-[16px] leading-[26px] text-ink-muted">
            A plain summary of who can read your mail, what is kept, and what is blocked.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {guarantees.map(({ icon: Icon, tint, title, body, detail }) => (
            <section
              key={title}
              className="flex flex-col gap-4 rounded-3xl border bg-surface-lowest p-6 shadow-soft sm:p-8"
            >
              <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${tint}`}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <h2 className="text-[19px] leading-[1.35] font-semibold tracking-[-0.2px] text-ink">
                {title}
              </h2>
              <p className="text-[14px] leading-[22px] text-ink-muted">{body}</p>
              <p className="mt-auto rounded-xl bg-surface-low px-4 py-3 text-[12px] leading-[18px] font-medium text-primary">
                {detail}
              </p>
            </section>
          ))}
        </div>

        <div className="grid gap-x-8 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {finePrint.map((item) => (
            <section key={item.title} className="border-t-2 pt-5">
              <h2 className="text-[15px] font-semibold text-ink">{item.title}</h2>
              <p className="mt-2 text-[13px] leading-[21px] text-ink-muted">{item.body}</p>
            </section>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-6 rounded-3xl bg-primary p-6 text-on-primary sm:p-8 dark:bg-primary-container dark:text-on-primary-container">
          <div>
            <h2 className="font-display text-[24px] leading-[1.25] font-semibold tracking-[-0.4px]">
              Ready to open your inbox?
            </h2>
            <p className="mt-1 text-[14px] leading-[22px]">
              Name an address, or generate a random one.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            {isActive ? null : (
              <Link
                href="/sign-in"
                className={buttonClass("tonal", "md", "focus-visible:outline-white!")}
              >
                Sign in
              </Link>
            )}
            <Link
              href="/inboxes"
              className={buttonClass("warning", "md", "focus-visible:outline-white!")}
            >
              Open Inbox
            </Link>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
