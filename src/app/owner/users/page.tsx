import { guardOwner } from "@/components/auth/guards";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";
import { UsersClient } from "@/components/owner/users-client";

export const dynamic = "force-dynamic";

export default async function OwnerUsersPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  return (
    <>
      <OwnerPageHeader
        title="Users"
        description="View account roles, disclosure acceptance timestamps, and active inbox counts. Enable or disable member accounts as needed."
      />
      <UsersClient currentOwnerId={guard.user.id} />
    </>
  );
}
