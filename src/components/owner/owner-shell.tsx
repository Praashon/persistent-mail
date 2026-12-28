import Link from "next/link";
import { ShieldX } from "lucide-react";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";

/** Rendered by the owner layout and every owner page when the server denies access. */
export function OwnerDenied({ kind }: { kind: "forbidden" | "disabled" }) {
  return (
    <main
      id="main"
      className="mx-auto flex max-w-[640px] flex-col items-center px-4 py-24 text-center"
    >
      <span className="mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-error-container text-on-error-container border shadow-soft">
        <ShieldX aria-hidden="true" className="h-7 w-7" />
      </span>
      <h1 className="font-display font-semibold text-[32px] leading-[38px] tracking-[-0.6px]">
        {kind === "disabled" ? "Account disabled" : "403 · Owner access required"}
      </h1>
      <p className="mt-3 text-[16px] leading-[26px] text-ink-muted">
        {kind === "disabled"
          ? "This account has been disabled by the service owner."
          : "The owner control panel is only available to the configured service owner. This check is enforced on the server."}
      </p>
      <Link href="/" className={buttonClass("tonal", "md", "mt-8")}>
        Back to home
      </Link>
    </main>
  );
}

/** Standard page heading used across owner pages. */
export function OwnerPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="pm-enter mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display font-semibold text-[28px] leading-[34px] tracking-[-0.4px] text-ink">
          {title}
        </h1>
        {description ? (
          <div className="mt-1 max-w-[720px] text-[14px] leading-[22px] text-ink-muted">
            {description}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
