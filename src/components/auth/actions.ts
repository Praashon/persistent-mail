"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { isDevAuthBypassEnabled } from "@/lib/env";

const DEV_EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

function devBypassAllowed(): boolean {
  if (process.env.NODE_ENV !== "development") {
    return false;
  }
  try {
    return isDevAuthBypassEnabled();
  } catch {
    return false;
  }
}

function safeErrorType(error: AuthError): string {
  const type = typeof error.type === "string" ? error.type : "Default";
  return /^[A-Za-z]{1,40}$/.test(type) ? type : "Default";
}

export async function signInWithGoogle(): Promise<void> {
  try {
    await signIn("google", { redirectTo: "/inboxes" });
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(`/sign-in?error=${safeErrorType(error)}`);
    }
    throw error;
  }
}

/** Development-only sign-in. Re-checks the bypass gate on every call. */
export async function signInWithDevCredentials(formData: FormData): Promise<void> {
  if (!devBypassAllowed()) {
    redirect("/sign-in?error=AccessDenied");
  }
  const raw = formData.get("email");
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (email.length > 254 || !DEV_EMAIL_PATTERN.test(email)) {
    redirect("/sign-in?error=CredentialsSignin");
  }
  try {
    await signIn("dev-credentials", { email, redirectTo: "/inboxes" });
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(`/sign-in?error=${safeErrorType(error)}`);
    }
    throw error;
  }
}

export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: "/" });
}
