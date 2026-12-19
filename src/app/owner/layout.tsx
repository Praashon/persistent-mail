import type { ReactNode } from "react";
import { guardOwner } from "@/components/auth/guards";
import { OwnerNav } from "@/components/owner/owner-nav";
import { OwnerDenied } from "@/components/owner/owner-shell";
import { SiteHeader } from "@/components/site-header";

export const dynamic = "force-dynamic";

export default async function OwnerLayout({ children }: { children: ReactNode }) {
  const guard = await guardOwner();
  if (guard.kind !== "owner") {
    return (
      <>
        <SiteHeader signedIn />
        <OwnerDenied kind={guard.kind} />
      </>
    );
  }

  return (
    <>
      <SiteHeader user={guard.user} wide />
      <div className="bg-surface-low">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-4 py-4 sm:px-8">
          <p className="text-[12px] font-semibold tracking-[0.6px] text-secondary uppercase">
            Owner control panel · every action is enforced server-side and audit-logged
          </p>
          <OwnerNav />
        </div>
      </div>
      <main id="main" className="mx-auto max-w-[1400px] px-4 py-8 sm:px-8">
        {children}
      </main>
    </>
  );
}
