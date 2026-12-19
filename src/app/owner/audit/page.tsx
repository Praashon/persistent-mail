import { guardOwner } from "@/components/auth/guards";
import { AuditClient } from "@/components/owner/audit-client";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";

export const dynamic = "force-dynamic";

export default async function OwnerAuditPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  return (
    <>
      <OwnerPageHeader
        title="Audit log"
        description="Chronological record of owner reads, exports, deletions, account changes, and invite actions. Retained for 90 days."
      />
      <AuditClient />
    </>
  );
}
