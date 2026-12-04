"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type NavLinkDef = { href: string; label: string; exact?: boolean; also?: string };

export function StaffNavLinksLive({ links }: { links: NavLinkDef[] }) {
  return <StaffNavLinks links={links} pathname={usePathname()} />;
}

/**
 * The area's pages. Beside the name on wide screens; on phones, a row of its
 * own under it that scrolls sideways, with the current page brought into view
 * and the edge faded while more links are hidden.
 */
export function StaffNavLinks({ links, pathname }: { links: NavLinkDef[]; pathname: string | null }) {
  const ref = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const update = () => setMore(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    return () => {
      nav.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [pathname]);

  return (
    <nav
      ref={ref}
      aria-label="Páginas da área"
      className={`order-last -mx-4 flex w-[calc(100%+2rem)] min-w-0 gap-1 overflow-x-auto px-4 pb-2 [scrollbar-width:none] md:order-none md:mx-0 md:w-auto md:px-0 md:pb-0 ${
        more ? "[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]" : ""
      }`}
    >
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
            className={`shrink-0 rounded-lg px-3 py-1.5 text-[14px] font-medium whitespace-nowrap transition-colors ${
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
