import { guardOwner } from "@/components/auth/guards";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";
import { RequestsClient } from "@/components/owner/requests-client";

export const dynamic = "force-dynamic";

export default async function OwnerRequestsPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  return (
    <>
      <OwnerPageHeader
        title="Requests"
        description="Review public invite requests as plain text, approve or decline them, or delete them early. All requests are deleted automatically 30 days after submission."
      />
      <RequestsClient />
    </>
  );
}
