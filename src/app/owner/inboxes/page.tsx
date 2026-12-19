import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listAllInboxesForOwner } from "@/lib/services/inboxes";
import { guardOwner } from "@/components/auth/guards";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Owner · Inboxes",
};

export default async function OwnerInboxesPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  const env = getEnv();
  const inboxes = await listAllInboxesForOwner(getDb(), env, guard.user.id, {
    includeDeleted: true,
  });

  return (
    <>
      <OwnerPageHeader
        title="All inboxes"
        description="Inspect any member's active or deleted tombstone inbox via the audited owner routes."
      />
      <InboxWorkspace
        mode="owner"
        initialInboxes={inboxes}
        maxInboxesPerAccount={env.MAX_INBOXES_PER_ACCOUNT}
        maxActiveInboxesGlobal={env.MAX_ACTIVE_INBOXES_GLOBAL}
        maxMessagesPerInbox={env.MAX_MESSAGES_PER_INBOX}
        apiBase="/api/owner/inboxes"
        routeBase="/owner/inboxes"
      />
    </>
  );
}
