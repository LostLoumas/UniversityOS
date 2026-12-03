import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LogOut } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { getViewer } from "@/lib/auth";
import { StaffNavLinks, StaffNavLinksLive } from "./staff-nav-links";

async function Who() {
  const v = await getViewer();
  if (!v) return null;
  return <span className="hidden text-[13px] text-ink-2 sm:inline">{v.fullName}</span>;
}

export function StaffShell({
  area,
  links,
  children,
}: {
  area: string;
  links: { href: string; label: string; exact?: boolean; also?: string }[];
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh">
      <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-6 px-4 md:px-8">
          <Link href={links[0].href} className="shrink-0">
            <span className="font-display text-[19px] font-medium tracking-tight">UniversityOS</span>
            <span className="ml-2 hidden text-[12px] font-medium text-ink-3 sm:inline">{area}</span>
          </Link>
          <Suspense fallback={<StaffNavLinks links={links} pathname={null} />}>
            <StaffNavLinksLive links={links} />
          </Suspense>
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={<span aria-hidden />}>
              <Who />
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
