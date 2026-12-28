import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const session = await getOptionalSession();
  redirect(session.user?.status === "active" ? "/inboxes" : "/sign-in");
}
