import { notFound } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listAllInboxesForOwner } from "@/lib/services/inboxes";
import { guardOwner } from "@/components/auth/guards";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Owner · Inspect Inbox",
};

export default async function OwnerInboxDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  const { id } = await params;
  const env = getEnv();
  const inboxes = await listAllInboxesForOwner(getDb(), env, guard.user.id, {
    includeDeleted: true,
  });
  if (!inboxes.some((inbox) => inbox.id === id)) {
    notFound();
  }

  return (
    <>
      <OwnerPageHeader
        title="Inspect inbox"
        description="All reads, exports, and deletions use the distinct audited owner routes."
      />
      <InboxWorkspace
        mode="owner"
        initialInboxes={inboxes}
        initialInboxId={id}
        maxInboxesPerAccount={env.MAX_INBOXES_PER_ACCOUNT}
        maxActiveInboxesGlobal={env.MAX_ACTIVE_INBOXES_GLOBAL}
        maxMessagesPerInbox={env.MAX_MESSAGES_PER_INBOX}
        apiBase="/api/owner/inboxes"
        routeBase="/owner/inboxes"
      />
    </>
  );
}
