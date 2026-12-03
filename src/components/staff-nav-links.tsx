"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavLinkDef = { href: string; label: string; exact?: boolean; also?: string };

export function StaffNavLinksLive({ links }: { links: NavLinkDef[] }) {
  return <StaffNavLinks links={links} pathname={usePathname()} />;
}

export function StaffNavLinks({ links, pathname }: { links: NavLinkDef[]; pathname: string | null }) {
  return (
    <nav className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]">
      {links.map((l) => {
        const active =
          pathname !== null &&
          ((l.exact ? pathname === l.href : pathname.startsWith(l.href)) ||
            (l.also !== undefined && pathname.startsWith(l.also)));
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 text-[14px] font-medium whitespace-nowrap transition-colors ${
              active ? "bg-rio-soft text-rio" : "text-ink-2 hover:bg-sunken hover:text-ink"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
