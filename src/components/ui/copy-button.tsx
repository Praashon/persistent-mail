"use client";

import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

/** Copy button with a 3D flip-to-check confirmation and toast feedback. */
export function CopyButton({
  value,
  label = "Copy",
  copiedMessage = "Copied to clipboard",
  className = "",
  showLabel = true,
  variant = "tonal",
}: {
  value: string;
  label?: string;
  copiedMessage?: string;
  className?: string;
  showLabel?: boolean;
  variant?: "tonal" | "primary" | "ghost";
}) {
  const { notify } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    },
    [],
  );

  const onCopy = useCallback(async () => {
    const ok = await copyText(value);
    if (!ok) {
      notify("Copy failed. Select the text and copy it manually.", "error");
      return;
    }
    setCopied(true);
    notify(copiedMessage, "success");
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }, [copiedMessage, notify, value]);

  const tone =
    variant === "primary"
      ? "bg-primary text-on-primary shadow-teal"
      : variant === "ghost"
        ? "bg-transparent text-ink hover:bg-surface-container"
        : "bg-surface-container text-ink hover:bg-surface-high shadow-soft";

  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={showLabel ? undefined : label}
      className={`cairn-btn inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold tracking-[0.4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${tone} ${className}`}
    >
      <span
        key={copied ? "copied" : "idle"}
        className={copied ? "cairn-flip inline-flex" : "inline-flex"}
      >
        {copied ? (
          <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
        ) : (
          <Copy aria-hidden="true" className="h-3.5 w-3.5" />
        )}
      </span>
      {showLabel ? <span>{copied ? "Copied" : label}</span> : null}
    </button>
  );
}
