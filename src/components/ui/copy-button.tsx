"use client";

import { Check, Copy } from "lucide-react";
import { type ButtonVariant, buttonClass } from "@/components/ui/button";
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

/** Copy button that swaps to a check mark and shows a toast. */
export function CopyButton({
  value,
  label = "Copy",
  copiedMessage = "Copied to clipboard",
  className = "",
  showLabel = true,
  variant = "tonal",
  shortcut,
}: {
  value: string;
  label?: string;
  copiedMessage?: string;
  className?: string;
  showLabel?: boolean;
  variant?: ButtonVariant;
  /** Keyboard hint after the label, hidden on small screens. */
  shortcut?: string;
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

  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={showLabel ? undefined : label}
      title={showLabel ? undefined : label}
      className={buttonClass(variant, showLabel ? "sm" : "icon", className)}
    >
      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      {showLabel ? <span>{copied ? "Copied" : label}</span> : null}
      {shortcut ? <span className="max-sm:hidden">({shortcut})</span> : null}
    </button>
  );
}
