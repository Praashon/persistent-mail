"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/owner", label: "Overview" },
  { href: "/owner/users", label: "Users" },
  { href: "/owner/inboxes", label: "Inboxes" },
  { href: "/owner/audit", label: "Audit log" },
] as const;

export function OwnerNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Owner control panel" className="flex gap-2 overflow-x-auto p-1 -m-1">
      {items.map((item) => {
        const active =
          item.href === "/owner" ? pathname === "/owner" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`pm-btn rounded-full border px-4 py-1.5 text-[13px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              active
                ? "border-primary bg-primary text-on-primary"
                : "bg-surface-lowest text-ink-muted hover:border-primary hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
