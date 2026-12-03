"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  CalendarClock,
  ClipboardCheck,
  Ellipsis,
  FileText,
  GraduationCap,
  House,
  LogOut,
  Sheet,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import { logoutAction } from "@/app/actions/auth";

type Item = { href: string; label: string; icon: typeof House };

const ACADEMIC: Item[] = [
  { href: "/estudante", label: "Início", icon: House },
  { href: "/estudante/notas", label: "Notas", icon: GraduationCap },
  { href: "/estudante/pautas", label: "Pautas", icon: Sheet },
  { href: "/estudante/horario", label: "Horário", icon: CalendarClock },
  { href: "/estudante/presencas", label: "Presenças", icon: ClipboardCheck },
];
const SERVICES: Item[] = [
  { href: "/estudante/propinas", label: "Propinas", icon: Wallet },
  { href: "/estudante/documentos", label: "Documentos", icon: FileText },
  { href: "/estudante/notificacoes", label: "Notificações", icon: Bell },
];
const TABS: Item[] = [ACADEMIC[0], ACADEMIC[1], ACADEMIC[3], SERVICES[0]];
const MORE: Item[] = [ACADEMIC[2], ACADEMIC[4], SERVICES[1], SERVICES[2], { href: "/estudante/perfil", label: "Perfil", icon: UserRound }];

/**
 * Nav components take `pathname` as a prop so the layout can render them in
 * the static shell (pathname = null, nothing highlighted) and stream the
 * active state in behind Suspense via the `…Live` wrappers.
 */
function activeMatcher(pathname: string | null) {
  return (href: string) =>
    pathname !== null && (href === "/estudante" ? pathname === href : pathname.startsWith(href));
}

type SidebarProps = { brand: ReactNode; unreadBadge: ReactNode; userChip: ReactNode };

export function StudentSidebarLive(props: SidebarProps) {
  return <StudentSidebar {...props} pathname={usePathname()} />;
}

export function StudentTabBarLive() {
  return <StudentTabBar pathname={usePathname()} />;
}

export function StudentSidebar({
  brand,
  unreadBadge,
  userChip,
  pathname,
}: SidebarProps & { pathname: string | null }) {
  const isActive = activeMatcher(pathname);
  const link = (i: Item) => {
    const active = isActive(i.href);
    return (
      <Link
        key={i.href}
        href={i.href}
        aria-current={active ? "page" : undefined}
        className={`group flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] font-medium transition-colors ${
          active ? "bg-rio-soft text-rio" : "text-ink-2 hover:bg-sunken hover:text-ink"
        }`}
      >
        <i.icon className="size-[18px] shrink-0" strokeWidth={active ? 2.2 : 1.8} />
        <span className="flex-1">{i.label}</span>
        {i.href === "/estudante/notificacoes" && unreadBadge}
      </Link>
    );
  };

  return (
    <aside className="no-print sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-line bg-surface px-4 py-6 lg:flex">
      <Link href="/estudante" className="mb-8 block px-3">
        <span className="block min-h-7 font-display text-[22px] font-medium tracking-tight text-ink">{brand}</span>
        <span className="mt-0.5 block text-[12px] font-medium text-ink-3">Portal do Estudante</span>
      </Link>
      <p className="eyebrow mb-2 px-3">Académico</p>
      <nav className="flex flex-col gap-0.5">{ACADEMIC.map(link)}</nav>
      <p className="eyebrow mt-6 mb-2 px-3">Serviços</p>
      <nav className="flex flex-col gap-0.5">{SERVICES.map(link)}</nav>
      <div className="mt-auto border-t border-line pt-4">
        {userChip}
        <form action={logoutAction}>
          <button className="mt-1 flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] font-medium text-ink-2 hover:bg-sunken hover:text-ink">
            <LogOut className="size-[18px]" strokeWidth={1.8} />
            Terminar sessão
          </button>
        </form>
      </div>
    </aside>
  );
}

export function StudentTopBar({ brand, unreadBadge }: { brand: ReactNode; unreadBadge: ReactNode }) {
  return (
    <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line/70 bg-canvas/85 px-4 backdrop-blur-md lg:hidden">
      <Link href="/estudante" className="font-display text-[19px] font-medium tracking-tight">
        {brand}
      </Link>
      <Link
        href="/estudante/notificacoes"
        aria-label="Notificações"
        className="relative grid size-10 place-items-center rounded-full text-ink-2 hover:bg-sunken"
      >
        <Bell className="size-5" strokeWidth={1.8} />
        <span className="absolute top-1 right-0.5">{unreadBadge}</span>
      </Link>
    </header>
  );
}

export function StudentTabBar({ pathname }: { pathname: string | null }) {
  const isActive = activeMatcher(pathname);
  const [open, setOpen] = useState(false);
  const moreActive = MORE.some((m) => isActive(m.href));

  // Close the sheet whenever the route changes.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const tab = (i: Item) => {
    const active = isActive(i.href);
    return (
      <Link
        key={i.href}
        href={i.href}
        aria-current={active ? "page" : undefined}
        className={`flex flex-1 flex-col items-center gap-1 pt-2 pb-1 text-[11px] font-semibold transition-colors ${
          active ? "text-rio" : "text-ink-3"
        }`}
      >
        <i.icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.7} />
        {i.label}
      </Link>
    );
  };

  return (
    <>
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface/92 px-2 pb-[max(env(safe-area-inset-bottom),6px)] backdrop-blur-md lg:hidden"
        aria-label="Navegação principal"
      >
        {TABS.map(tab)}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className={`flex flex-1 flex-col items-center gap-1 pt-2 pb-1 text-[11px] font-semibold ${
            moreActive ? "text-rio" : "text-ink-3"
          }`}
        >
          <Ellipsis className="size-[22px]" strokeWidth={1.7} />
          Mais
        </button>
      </nav>

      <div
        className={`fixed inset-0 z-50 lg:hidden ${open ? "" : "pointer-events-none"}`}
        aria-hidden={!open}
      >
        <div
          className={`absolute inset-0 bg-ink/25 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`}
          onClick={() => setOpen(false)}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mais opções"
          className={`absolute inset-x-0 bottom-0 rounded-t-[22px] bg-surface px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] shadow-[var(--shadow-float)] transition-transform duration-300 ease-[var(--ease-out-soft)] ${
            open ? "translate-y-0" : "translate-y-full"
          }`}
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" />
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="font-display text-[20px]">Mais</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="grid size-9 place-items-center rounded-full text-ink-2 hover:bg-sunken"
              aria-label="Fechar"
            >
              <X className="size-5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {MORE.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                tabIndex={open ? 0 : -1}
                className={`flex flex-col items-center gap-2 rounded-2xl border px-2 py-4 text-[13px] font-semibold ${
                  isActive(i.href) ? "border-rio/30 bg-rio-soft text-rio" : "border-line text-ink-2"
                }`}
              >
                <i.icon className="size-6" strokeWidth={1.7} />
                {i.label}
              </Link>
            ))}
            <form action={logoutAction} className="contents">
              <button
                tabIndex={open ? 0 : -1}
                className="flex flex-col items-center gap-2 rounded-2xl border border-line px-2 py-4 text-[13px] font-semibold text-ink-2"
              >
                <LogOut className="size-6" strokeWidth={1.7} />
                Sair
              </button>
            </form>
          </div>
        </div>
      </div>
    </>
  );
}
