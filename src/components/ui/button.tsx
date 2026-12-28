import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant =
  "primary" | "secondary" | "soft" | "tonal" | "ghost" | "danger" | "dangerSoft" | "warning";
export type ButtonSize = "icon" | "sm" | "md" | "lg";

const base =
  "pm-btn inline-flex items-center justify-center gap-1.5 rounded-xl border font-sans font-medium whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-on-primary hover:opacity-90",
  secondary: "border-transparent bg-secondary text-on-secondary hover:opacity-90",
  soft: "border-transparent bg-primary-container text-on-primary-container hover:border-primary",
  tonal: "bg-surface-lowest text-ink hover:border-primary",
  ghost: "border-transparent bg-transparent text-ink hover:bg-surface-container",
  danger: "border-transparent bg-error text-on-error hover:opacity-90",
  dangerSoft: "border-transparent bg-error-container text-on-error-container hover:border-error",
  warning:
    "border-transparent bg-secondary-container text-on-secondary-container hover:border-secondary",
};

const sizes: Record<ButtonSize, string> = {
  icon: "h-8 w-8 shrink-0",
  sm: "h-8 px-3 text-[12px]",
  md: "h-10 px-4 text-[14px]",
  lg: "h-12 px-6 text-[15px]",
};

export function buttonClass(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  extra = "",
): string {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`.trim();
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export const inputClass =
  "w-full rounded-xl border bg-surface-low px-3 py-2.5 text-[14px] text-ink placeholder:text-ink-muted transition-colors duration-150 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export const labelClass = "text-[12px] font-medium text-ink-muted";
