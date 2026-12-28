"use client";

import type { ReactNode } from "react";
import { signOutAction } from "@/components/auth/actions";
import { turnOffPushForSignOut } from "@/components/inbox/push-client";

/** Signs out, first turning background notifications off on this device. */
export function SignOutForm({ children }: { children: ReactNode }) {
  return (
    <form
      action={async () => {
        await turnOffPushForSignOut();
        await signOutAction();
      }}
    >
      {children}
    </form>
  );
}
