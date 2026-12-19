"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/owner", label: "Overview" },
  { href: "/owner/invites", label: "Invites" },
  { href: "/owner/requests", label: "Requests" },
  { href: "/owner/users", label: "Users" },
  { href: "/owner/inboxes", label: "Inboxes" },
  { href: "/owner/audit", label: "Audit log" },
] as const;

export function OwnerNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Owner control panel" className="flex gap-1 overflow-x-auto pb-1">
      {items.map((item) => {
        const active =
          item.href === "/owner" ? pathname === "/owner" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`cairn-btn rounded-[6px] px-3 py-2 text-[14px] font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              active
                ? "bg-secondary text-on-secondary shadow-violet"
                : "bg-surface-container text-ink-muted hover:bg-surface-high hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
