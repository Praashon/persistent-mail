import { CircleAlert, Info, ShieldAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

export type NoticeTone = "info" | "warning" | "error" | "owner" | "success";

const tones: Record<NoticeTone, string> = {
  info: "bg-surface-container text-ink",
  warning: "bg-warning text-on-warning",
  error: "bg-error-container text-on-error-container",
  owner: "bg-secondary text-on-secondary",
  success: "bg-success text-on-success",
};

const icons = {
  info: Info,
  warning: TriangleAlert,
  error: CircleAlert,
  owner: ShieldAlert,
  success: Info,
} as const;

/** Tonal notice block (no borders, no gradients). */
export function Notice({
  tone = "info",
  title,
  children,
  className = "",
  role,
}: {
  tone?: NoticeTone;
  title?: string;
  children?: ReactNode;
  className?: string;
  role?: "alert" | "status" | "note";
}) {
  const Icon = icons[tone];
  return (
    <div
      role={role}
      className={`flex items-start gap-3 rounded-[10px] px-4 py-3 text-[14px] leading-[22px] ${tones[tone]} ${className}`}
    >
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={title ? "mt-0.5 opacity-95" : ""}>{children}</div> : null}
      </div>
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "primary" | "secondary" | "warning" | "error" | "success";
  className?: string;
}) {
  const map = {
    neutral: "bg-surface-high text-ink-muted",
    primary: "bg-primary-container text-on-primary-container",
    secondary: "bg-secondary text-on-secondary",
    warning: "bg-warning text-on-warning",
    error: "bg-error-container text-on-error-container",
    success: "bg-success text-on-success",
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[12px] leading-4 font-semibold tracking-[0.4px] ${map[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
