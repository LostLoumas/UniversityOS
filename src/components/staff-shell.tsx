import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LogOut, UserRound } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { getViewer } from "@/lib/auth";
import { academicHomeFor, adminHomeFor, canAny, tesourariaHomeFor, type Permission } from "@/lib/permissions";
import { scopeName } from "@/lib/dal/scope";
import { countUnread } from "@/lib/dal/student";
import { AREA_BASE, type StaffArea } from "@/lib/staff-areas";
import { AreaMenu, NotificationsLink, StaffNavLinksLive } from "./staff-nav-links";

export type StaffLink = { href: string; label: string; exact?: boolean; also?: string; perms?: Permission[] };
type AreaKey = StaffArea;

/** The person's name (an icon on narrower screens), leading to their account. */
async function Who({ area }: { area: AreaKey }) {
  const v = await getViewer();
  if (!v) return null;
  const scope = await scopeName(v);
  return (
    <Link
      href={`${AREA_BASE[area]}/conta`}
      aria-label={`A sua conta: ${v.fullName}`}
      title="A sua conta"
      className="grid size-9 place-items-center rounded-full text-ink-2 hover:bg-sunken xl:block xl:size-auto xl:rounded-lg xl:px-2 xl:py-1 xl:text-right"
    >
      <UserRound className="size-[18px] xl:hidden" />
      <span className="hidden text-[13px] leading-tight whitespace-nowrap xl:block">
        {v.fullName}
        {scope && <span className="block text-[11px] text-ink-3">Âmbito: {scope}</span>}
      </span>
    </Link>
  );
}

/** Only the links this person may open. */
async function NavLinks({ links }: { links: StaffLink[] }) {
  const v = await getViewer();
  if (!v) return null;
  const visible = links
    .filter((l) => !l.perms || canAny(v, l.perms))
    .map(({ href, label, exact, also }) => ({ href, label, exact, also }));
  return <StaffNavLinksLive links={visible} />;
}

/** The bell, leading to this person's notifications inside the current area. */
async function Notifications({ area }: { area: AreaKey }) {
  const v = await getViewer();
  if (!v) return null;
  return <NotificationsLink href={`${AREA_BASE[area]}/notificacoes`} unread={await countUnread(v)} />;
}

/** Links to the other areas this person can work in. */
async function AreaSwitcher({ current }: { current: AreaKey }) {
  const v = await getViewer();
  if (!v) return null;
  const areas: { key: AreaKey; label: string; href: string | null }[] = [
    { key: "docente", label: "Docência", href: v.role === "lecturer" ? "/docente" : null },
    { key: "academico", label: "Área Académica", href: academicHomeFor(v) },
    { key: "tesouraria", label: "Tesouraria", href: tesourariaHomeFor(v) },
    { key: "admin", label: "Administração", href: adminHomeFor(v) },
  ];
  const others = areas.filter((a) => a.key !== current && a.href).map((a) => ({ ...a, href: a.href! }));
  if (others.length === 0) return null;
  return (
    <>
      {/* Below lg, a menu: there is no room for the links beside the area's own pages. */}
      <AreaMenu areas={others} />
      <nav aria-label="Outras áreas" className="hidden items-center gap-1 lg:flex">
      {others.map((a) => (
        <Link
          key={a.key}
          href={a.href}
          className="rounded-full border border-line px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-ink-2 transition-colors hover:border-rio/40 hover:text-rio"
        >
          {a.label} →
        </Link>
      ))}
      </nav>
    </>
  );
}

export function StaffShell({
  area,
  areaKey,
  links,
  children,
}: {
  area: string;
  areaKey: AreaKey;
  links: StaffLink[];
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh">
      <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
        {/* On phones the area's pages get a row of their own under the name. */}
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 px-4 md:h-14 md:flex-nowrap md:gap-6 md:px-8">
          <Link href={links[0].href} className="flex h-14 shrink-0 items-center md:h-auto">
            <span className="font-display text-[19px] font-medium tracking-tight">UniversityOS</span>
            <span className="ml-2 hidden text-[12px] font-medium text-ink-3 sm:inline">{area}</span>
          </Link>
          <Suspense fallback={<nav className="order-last h-10 w-full md:order-none md:h-auto md:w-auto md:flex-1" aria-hidden />}>
            <NavLinks links={links} />
          </Suspense>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <Suspense fallback={<span className="size-9" aria-hidden />}>
              <Notifications area={areaKey} />
            </Suspense>
            <Suspense fallback={null}>
              <AreaSwitcher current={areaKey} />
            </Suspense>
            <Suspense fallback={<span aria-hidden />}>
              <Who area={areaKey} />
            </Suspense>
            <form action={logoutAction}>
              <button
                className="grid size-9 place-items-center rounded-full text-ink-2 hover:bg-sunken"
                aria-label="Terminar sessão"
                title="Terminar sessão"
              >
                <LogOut className="size-[18px]" />
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] px-4 pt-6 pb-16 md:px-8 md:pt-10">{children}</main>
    </div>
  );
}
