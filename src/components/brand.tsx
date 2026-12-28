import Link from "next/link";

/** `PM` mark and product name, linking home. */
export function BrandLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/"
      className={`inline-flex shrink-0 items-center gap-2 rounded-xl text-ink transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${className}`}
    >
      <span
        aria-hidden="true"
        className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-[13px] font-semibold text-on-primary"
      >
        PM
      </span>
      <span className="text-[15px] font-semibold tracking-[-0.2px] whitespace-nowrap">
        Persistent Mail
      </span>
    </Link>
  );
}
