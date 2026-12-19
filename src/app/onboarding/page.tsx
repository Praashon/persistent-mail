import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { OnboardingForm } from "@/components/onboarding/onboarding-form";
import { SiteFooter, SiteHeader } from "@/components/site-header";
import { CharacterStage } from "@/components/ui/character-stage";
import { Notice } from "@/components/ui/notice";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Redeem Invite",
};

export default async function OnboardingPage() {
  const session = await getOptionalSession();
  if (session.user?.status === "active") {
    redirect("/inboxes");
  }
  if (session.user?.status === "disabled") {
    return (
      <div className="flex min-h-screen flex-col bg-surface">
        <SiteHeader user={session.user} signedIn />
        <main id="main" className="mx-auto flex max-w-[600px] flex-1 items-center px-4 py-16">
          <Notice tone="error" title="Account disabled">
            This account has been disabled by the service owner.
          </Notice>
        </main>
        <SiteFooter />
      </div>
    );
  }
  if (!session.pendingInvite) {
    redirect("/sign-in");
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <SiteHeader signedIn />
      <main
        id="main"
        className="mx-auto flex w-full max-w-[980px] flex-1 items-center px-4 py-12 sm:px-8"
      >
        <div className="grid w-full grid-cols-1 items-center gap-8 rounded-[20px] bg-surface-low p-6 shadow-lift sm:p-10 lg:grid-cols-12">
          <div className="cairn-enter flex flex-col items-center gap-4 text-center lg:col-span-5">
            <CharacterStage
              name="key-keeper"
              alt="3D character holding an invite key and envelope"
              size={250}
              priority
              tone="teal"
              className="aspect-square w-full max-w-[270px]"
            />
            <p className="max-w-[280px] text-[13px] leading-[19px] text-ink-muted">
              Only invited accounts can create alias inboxes. Your invite code is hashed and
              redeemed in the same transaction that creates your account.
            </p>
          </div>
          <div className="cairn-enter rounded-[14px] bg-surface-lowest p-6 shadow-soft lg:col-span-7">
            <p className="text-[12px] font-semibold tracking-[0.6px] text-primary uppercase">
              Account onboarding
            </p>
            <h1 className="mt-1 font-display text-[28px] leading-[34px] tracking-[-0.4px] text-ink">
              Activate your account
            </h1>
            <p className="mt-2 mb-5 text-[14px] leading-[22px] text-ink-muted">
              Enter your single-use invite code and confirm the operator-access notice below.
            </p>
            <OnboardingForm email={session.pendingInvite.email} />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
