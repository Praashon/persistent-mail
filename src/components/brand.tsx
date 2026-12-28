import Link from "next/link";

/** `P.` mark (same drawing as src/app/icon.svg) and product name, linking home. */
export function BrandLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/"
      className={`flex w-fit shrink-0 items-center gap-2 rounded-xl text-ink transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${className}`}
    >
      <svg aria-hidden="true" viewBox="0 0 64 64" className="h-9 w-9 shrink-0">
        <rect width="64" height="64" rx="14" fill="#0f0f0e" />
        <path
          d="M18 16h16c8.2 0 13.5 4.8 13.5 12.2 0 7.5-5.3 12.3-13.5 12.3h-7.2V48H18V16zm8.8 17h6.6c3.2 0 5.3-1.8 5.3-4.8s-2.1-4.8-5.3-4.8h-6.6V33z"
          fill="#fafaf9"
        />
        <circle cx="47" cy="46" r="6" fill="#f05627" />
      </svg>
      <span className="text-[15px] font-semibold tracking-[-0.2px] whitespace-nowrap">
        Persistent Mail
      </span>
    </Link>
  );
}
