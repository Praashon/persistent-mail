import { notFound } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listUserInboxes } from "@/lib/services/inboxes";
import { guardMember } from "@/components/auth/guards";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { SiteHeader } from "@/components/site-header";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Inbox",
};

export default async function InboxDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const guard = await guardMember();
  if (guard.kind === "disabled") {
    return (
      <div className="min-h-screen bg-surface">
        <SiteHeader user={guard.user} signedIn />
        <main id="main" className="mx-auto max-w-[640px] px-4 py-16">
          <Notice tone="error" title="Account disabled">
            This account has been disabled by the service owner.
          </Notice>
        </main>
      </div>
    );
  }

  const { id } = await params;
  const env = getEnv();
  const inboxes = await listUserInboxes(getDb(), env, guard.user.id);
  if (!inboxes.some((inbox) => inbox.id === id)) {
    notFound();
  }

  return (
    <div className="min-h-screen bg-surface">
      <SiteHeader user={guard.user} wide />
      <main id="main" className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8">
        <InboxWorkspace
          mode="member"
          initialInboxes={inboxes}
          initialInboxId={id}
          mailDomain={env.MAIL_DOMAIN}
          maxInboxesPerAccount={env.MAX_INBOXES_PER_ACCOUNT}
          maxActiveInboxesGlobal={env.MAX_ACTIVE_INBOXES_GLOBAL}
          maxMessagesPerInbox={env.MAX_MESSAGES_PER_INBOX}
          apiBase="/api/inboxes"
          routeBase="/inboxes"
        />
      </main>
    </div>
  );
}
