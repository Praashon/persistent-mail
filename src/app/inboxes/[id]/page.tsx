import { notFound } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { getInboxMessages, listUserInboxes } from "@/lib/services/inboxes";
import { getPushConfig } from "@/lib/services/push";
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
  const db = getDb();
  const [inboxes, initialPage] = await Promise.all([
    listUserInboxes(db, env, guard.user.id),
    // On failure the workspace requests the messages itself and shows any error.
    getInboxMessages({
      db,
      env,
      inboxId: id,
      actorUserId: guard.user.id,
      asOwner: false,
    }).catch(() => null),
  ]);
  if (!inboxes.some((inbox) => inbox.id === id)) {
    notFound();
  }

  return (
    <InboxWorkspace
      mode="member"
      initialInboxes={inboxes}
      initialInboxId={id}
      initialPage={initialPage}
      isOwner={guard.user.role === "owner"}
      mailDomain={env.MAIL_DOMAIN}
      pushPublicKey={getPushConfig(env)?.publicKey ?? null}
      maxInboxesPerAccount={env.MAX_INBOXES_PER_ACCOUNT}
      maxActiveInboxesGlobal={env.MAX_ACTIVE_INBOXES_GLOBAL}
      maxMessagesPerInbox={env.MAX_MESSAGES_PER_INBOX}
      apiBase="/api/inboxes"
      routeBase="/inboxes"
    />
  );
}
