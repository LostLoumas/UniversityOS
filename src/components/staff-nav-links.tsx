"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, LayoutGrid } from "lucide-react";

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

/**
 * The other areas this person works in, as a small menu for screens too
 * narrow for the inline links. Closes on navigation and on a click elsewhere.
 */
export function AreaMenu({ areas }: { areas: { key: string; label: string; href: string }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  return (
    <details ref={ref} className="relative lg:hidden">
      <summary
        aria-label="Mudar de área"
        title="Mudar de área"
        className="grid size-9 cursor-pointer list-none place-items-center rounded-full text-ink-2 hover:bg-sunken [&::-webkit-details-marker]:hidden"
      >
        <LayoutGrid className="size-[18px]" />
      </summary>
      <nav aria-label="Áreas disponíveis" className="absolute top-11 right-0 z-40 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Outras áreas</p>
        {areas.map((a) => (
          <Link key={a.key} href={a.href} className="block rounded-lg px-2.5 py-2 text-[14px] font-medium text-ink-2 hover:bg-sunken hover:text-ink">
            {a.label} →
          </Link>
        ))}
      </nav>
    </details>
  );
}

/** The bell in the staff header, with the number of notifications not yet read. */
export function NotificationsLink({ href, unread }: { href: string; unread: number }) {
  const pathname = usePathname();
  const label = unread ? `Notificações (${unread} por ler)` : "Notificações";
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      aria-current={pathname === href ? "page" : undefined}
      className="relative grid size-9 place-items-center rounded-full text-ink-2 hover:bg-sunken aria-[current=page]:bg-rio-soft aria-[current=page]:text-rio"
    >
      <Bell className="size-[18px]" />
      {unread > 0 && (
        <span className="absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rio px-1 text-[11px] font-bold text-white tabular">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
