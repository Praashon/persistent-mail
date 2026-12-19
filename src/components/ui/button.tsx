import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "tonal" | "ghost" | "danger" | "warning";
export type ButtonSize = "sm" | "md" | "lg";

const base =
  "cairn-btn inline-flex items-center justify-center gap-2 rounded-[6px] font-sans font-semibold whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary shadow-teal hover:shadow-lift",
  secondary: "bg-secondary text-on-secondary shadow-violet hover:shadow-lift",
  tonal: "bg-surface-container text-ink shadow-soft hover:bg-surface-high",
  ghost: "bg-transparent text-ink hover:bg-surface-container",
  danger: "bg-error text-on-error shadow-soft hover:shadow-lift",
  warning: "bg-warning text-on-warning shadow-soft hover:shadow-lift",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-[12px] tracking-[0.4px]",
  md: "h-10 px-4 text-[14px] tracking-[0.2px]",
  lg: "h-12 px-6 text-[15px] tracking-[0.1px]",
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
  "w-full rounded-[6px] bg-surface-low px-3 py-2.5 text-[14px] text-ink placeholder:text-outline shadow-[inset_0_0_0_1px_transparent] transition-colors duration-150 focus-visible:bg-surface-lowest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export const labelClass = "text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase";
