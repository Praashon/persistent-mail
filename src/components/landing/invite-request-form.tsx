"use client";

import { CheckCircle2, Send } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Button, inputClass, labelClass } from "@/components/ui/button";
import { apiFetch, errorMessage } from "@/components/ui/client-utils";
import { Notice } from "@/components/ui/notice";

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const NOTE_MAX = 500;

interface TurnstileRenderOptions {
  sitekey: string;
  theme?: "light" | "dark" | "auto";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

function isUsableSiteKey(key: string | undefined): key is string {
  if (!key) {
    return false;
  }
  const trimmed = key.trim();
  if (trimmed.length < 8) {
    return false;
  }
  return !/placeholder|replace|your[-_]?site|changeme|example/i.test(trimmed);
}

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) {
    return Promise.resolve();
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }
  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error("turnstile-load-failed"));
    };
    document.head.appendChild(script);
  });
  return turnstileScriptPromise;
}

/**
 * Public "Request an invite" form. Turnstile is loaded client-side only, inside
 * this component. Submission never guarantees access.
 */
export function InviteRequestForm() {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const keyUsable = isUsableSiteKey(siteKey);

  const formId = useId();
  const widgetContainer = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);

  const [contactMethod, setContactMethod] = useState<"email" | "phone">("email");
  const [contactValue, setContactValue] = useState("");
  const [note, setNote] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!keyUsable || submitted) {
      return;
    }
    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !widgetContainer.current || !window.turnstile) {
          return;
        }
        widgetId.current = window.turnstile.render(widgetContainer.current, {
          sitekey: siteKey,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          callback: (value: string) => {
            setToken(value);
            setWidgetError(null);
          },
          "expired-callback": () => setToken(null),
          "error-callback": () => {
            setToken(null);
            setWidgetError("Verification failed to load. Refresh the page and try again.");
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setWidgetError(
            "The verification challenge could not be loaded. Check your connection or content blockers.",
          );
        }
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetId.current);
        } catch {
          // Widget already removed.
        }
      }
      widgetId.current = undefined;
    };
  }, [keyUsable, siteKey, submitted]);

  const resetWidget = useCallback(() => {
    setToken(null);
    if (widgetId.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetId.current);
      } catch {
        // Ignore reset failures; the user can reload.
      }
    }
  }, []);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!token) {
      setError("Please complete the verification challenge first.");
      return;
    }
    const value = contactValue.trim();
    if (!value) {
      setError("Please provide a contact value.");
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch<{ request: unknown }>("/api/invite-requests", {
        method: "POST",
        body: JSON.stringify({
          contactMethod,
          contactValue: value,
          note: note.trim().length > 0 ? note.trim() : null,
          turnstileToken: token,
        }),
      });
      setSubmitted(true);
      setContactValue("");
      setNote("");
    } catch (err) {
      setError(errorMessage(err, "Your request could not be submitted. Please try again later."));
      resetWidget();
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="cairn-pop flex flex-col items-start gap-3 rounded-[14px] bg-surface-lowest p-6 shadow-teal">
        <CheckCircle2 aria-hidden="true" className="h-8 w-8 text-primary" />
        <h3 className="font-display text-[22px] leading-7">Request received</h3>
        <p className="text-[14px] leading-[22px] text-ink-muted">
          Thanks. The owner reviews requests manually. Submitting does not guarantee access, and you
          will only hear back through the contact method you provided. Your request is deleted
          automatically 30 days after submission.
        </p>
        <Button variant="tonal" size="sm" onClick={() => setSubmitted(false)}>
          Submit another request
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      aria-describedby={`${formId}-purpose`}
      className="flex flex-col gap-4 rounded-[14px] bg-surface-lowest p-6 shadow-lift"
      noValidate
    >
      <div id={`${formId}-purpose`} className="text-[13px] leading-[19px] text-ink-muted">
        <p>
          <strong className="text-ink">Why we ask:</strong> your contact detail and optional note
          are used only so the owner can review your request and reach you out-of-band with an
          invite code.
        </p>
        <p className="mt-1">
          <strong className="text-ink">No guarantee of access.</strong> Requests are reviewed by
          hand. <strong className="text-ink">Automatic deletion</strong> happens 30 days after
          submission, whether or not it was resolved.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className={labelClass}>Contact method</legend>
        <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup">
          {(["email", "phone"] as const).map((method) => (
            <label
              key={method}
              className={`cairn-btn flex cursor-pointer items-center justify-center gap-2 rounded-[6px] px-3 py-2 text-[14px] font-semibold focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary ${
                contactMethod === method
                  ? "bg-primary text-on-primary shadow-teal"
                  : "bg-surface-container text-ink hover:bg-surface-high"
              }`}
            >
              <input
                type="radio"
                name="contactMethod"
                value={method}
                checked={contactMethod === method}
                onChange={() => setContactMethod(method)}
                className="sr-only"
              />
              {method === "email" ? "Email" : "Phone"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${formId}-contact`} className={labelClass}>
          {contactMethod === "email" ? "Email address" : "Phone number"}
        </label>
        <input
          id={`${formId}-contact`}
          type={contactMethod === "email" ? "email" : "tel"}
          autoComplete={contactMethod === "email" ? "email" : "tel"}
          inputMode={contactMethod === "email" ? "email" : "tel"}
          required
          maxLength={254}
          value={contactValue}
          onChange={(event) => setContactValue(event.target.value)}
          placeholder={contactMethod === "email" ? "you@example.com" : "+1 555 0100"}
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <label htmlFor={`${formId}-note`} className={labelClass}>
            Short note (optional)
          </label>
          <span className="font-mono text-[12px] text-outline tabular-nums">
            {note.length}/{NOTE_MAX}
          </span>
        </div>
        <textarea
          id={`${formId}-note`}
          rows={3}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(event) => setNote(event.target.value.slice(0, NOTE_MAX))}
          placeholder="How do you know the owner?"
          className={`${inputClass} resize-y`}
        />
      </div>

      {keyUsable ? (
        <div className="flex min-h-[68px] flex-col gap-2">
          <div ref={widgetContainer} />
          {widgetError ? (
            <p className="text-[13px] text-error" role="alert">
              {widgetError}
            </p>
          ) : null}
        </div>
      ) : (
        <Notice tone="warning" title="Invite requests are temporarily unavailable">
          The bot-protection challenge is not configured on this deployment, so requests cannot be
          submitted right now.
        </Notice>
      )}

      {error ? (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={!keyUsable || submitting || !token}
      >
        <Send aria-hidden="true" className="h-4 w-4" />
        {submitting ? "Submitting…" : "Request an invite"}
      </Button>
    </form>
  );
}
