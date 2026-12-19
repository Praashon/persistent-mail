"use client";

import Link from "next/link";
import { KeyRound, ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Button, inputClass, labelClass } from "@/components/ui/button";
import { apiFetch, errorMessage } from "@/components/ui/client-utils";
import { Notice } from "@/components/ui/notice";

export function OnboardingForm({ email }: { email: string }) {
  const formId = useId();
  const [inviteCode, setInviteCode] = useState("");
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!disclosureAccepted) {
      setError(
        "Please acknowledge that the service owner can read all messages before activating your account.",
      );
      return;
    }
    const trimmed = inviteCode.trim();
    if (!trimmed) {
      setError("Enter the single-use invite code shared by the owner.");
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch<{ user: { id: string } }>("/api/invites/redeem", {
        method: "POST",
        body: JSON.stringify({
          inviteCode: trimmed,
          disclosureAccepted: true,
        }),
      });
      // Full navigation ensures Auth.js refreshes the JWT from the live users table.
      window.location.assign("/inboxes");
    } catch (err) {
      setError(errorMessage(err, "Invite code could not be redeemed."));
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <div className="rounded-[10px] bg-surface-low px-4 py-3 text-[13px] text-ink-muted">
        Signed in as <span className="font-mono font-medium text-ink">{email}</span>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${formId}-code`} className={labelClass}>
          Single-use invite code
        </label>
        <input
          id={`${formId}-code`}
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={256}
          value={inviteCode}
          onChange={(event) => setInviteCode(event.target.value)}
          placeholder="PM-..."
          className={`${inputClass} font-mono`}
          required
        />
        <p className="text-[12px] leading-[18px] text-ink-muted">
          Invite codes expire after 7 days and can only be redeemed once.
        </p>
      </div>

      <label
        htmlFor={`${formId}-disclosure`}
        className="flex cursor-pointer items-start gap-3 rounded-[10px] bg-warning p-4 text-[14px] leading-[22px] text-on-warning focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
      >
        <input
          id={`${formId}-disclosure`}
          type="checkbox"
          checked={disclosureAccepted}
          onChange={(event) => setDisclosureAccepted(event.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 accent-[#006970]"
          required
        />
        <span>
          <strong className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
            Required owner-access acknowledgement
          </strong>
          I understand that the service owner can inspect every inbox and message on Persistent Mail
          and that owner access is recorded in the audit log. I have read the{" "}
          <Link href="/privacy" className="font-semibold underline">
            privacy notice
          </Link>
          .
        </span>
      </label>

      {error ? (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={submitting || !disclosureAccepted || inviteCode.trim().length === 0}
      >
        <KeyRound aria-hidden="true" className="h-4 w-4" />
        {submitting ? "Activating account…" : "Redeem invite & continue"}
      </Button>
    </form>
  );
}
