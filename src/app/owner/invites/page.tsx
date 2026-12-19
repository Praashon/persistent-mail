import { guardOwner } from "@/components/auth/guards";
import { InvitesClient } from "@/components/owner/invites-client";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";

export const dynamic = "force-dynamic";

export default async function OwnerInvitesPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  return (
    <>
      <OwnerPageHeader
        title="Invites"
        description="Generate single-use invite codes, share them out-of-band, and revoke unused codes. Codes expire after 7 days and are stored only as hashes."
      />
      <InvitesClient />
    </>
  );
}
