import { guardOwner } from "@/components/auth/guards";
import { OverviewPanel } from "@/components/owner/overview-panel";
import { OwnerDenied, OwnerPageHeader } from "@/components/owner/owner-shell";
import { Notice } from "@/components/ui/notice";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { getOwnerOverview, type OwnerOverview } from "@/lib/services/owner";

export const dynamic = "force-dynamic";

export default async function OwnerOverviewPage() {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return <OwnerDenied kind={guard.kind} />;
  }

  let overview: OwnerOverview | null = null;
  let loadError = false;

  try {
    overview = await getOwnerOverview(getDb(), getEnv());
  } catch {
    loadError = true;
  }

  return (
    <>
      <OwnerPageHeader
        title="Overview"
        description="Server-side database quota status, active account and inbox counts, and configured operating limits."
      />
      {loadError || !overview ? (
        <Notice tone="error" role="alert" title="Unable to load overview">
          Could not read service counts and quota status right now. Refresh the page or inspect
          server configuration without exposing secrets.
        </Notice>
      ) : (
        <OverviewPanel overview={overview} />
      )}
    </>
  );
}
