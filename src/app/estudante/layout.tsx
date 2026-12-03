import { Suspense } from "react";
import {
  StudentSidebar,
  StudentSidebarLive,
  StudentTabBar,
  StudentTabBarLive,
  StudentTopBar,
} from "@/components/student-nav";
import { getViewer } from "@/lib/auth";
import { applyStudentFeeRules, countUnread, getStudentProfile } from "@/lib/dal/student";

async function Brand() {
  const viewer = await getViewer();
  if (!viewer || viewer.role !== "student") return null;
  const p = await getStudentProfile(viewer);
  return <>{p.institution.shortName}</>;
}

async function UnreadBadge() {
  const viewer = await getViewer();
  if (!viewer) return null;
  // Reminders and late fees appear as notifications on any page, not only Propinas.
  await applyStudentFeeRules(viewer);
  const n = await countUnread(viewer);
  if (!n) return null;
  return (
    <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rio px-1 text-[11px] font-bold text-white tabular">
      {n}
    </span>
  );
}

async function UserChip() {
  const viewer = await getViewer();
  if (!viewer || viewer.role !== "student") return null;
  const p = await getStudentProfile(viewer);
  const initials = p.user.fullName
    .split(" ")
    .filter((_, i, a) => i === 0 || i === a.length - 1)
    .map((w) => w[0])
    .join("");
  return (
    <a href="/estudante/perfil" className="flex items-center gap-3 rounded-[10px] px-3 py-2 hover:bg-sunken">
      <span className="grid size-9 place-items-center rounded-full bg-rio-soft text-[13px] font-bold text-rio">
        {initials}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-semibold text-ink">{p.user.fullName.split(" ")[0]}</span>
        <span className="block font-mono text-[12px] text-ink-3">N.º {p.studentNumber}</span>
      </span>
    </a>
  );
}

/**
 * Every page here reads the session, so navigations wait on the server for
 * per-user data (with loading.tsx as the visible fallback). Opt out of
 * instant-navigation validation for this authenticated section.
 */
export const instant = false;

export default function StudentLayout({ children }: LayoutProps<"/estudante">) {
  const brand = (
    <Suspense fallback={<span className="opacity-0">·</span>}>
      <Brand />
    </Suspense>
  );
  const badge = (
    <Suspense fallback={<span aria-hidden />}>
      <UnreadBadge />
    </Suspense>
  );
  const sidebar = {
    brand,
    unreadBadge: badge,
    userChip: (
      <Suspense fallback={<div className="skeleton mx-3 h-10" />}>
        <UserChip />
      </Suspense>
    ),
  };
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<StudentSidebar {...sidebar} pathname={null} />}>
        <StudentSidebarLive {...sidebar} />
      </Suspense>
      <div className="min-w-0 flex-1">
        <StudentTopBar brand={brand} unreadBadge={badge} />
        <main className="mx-auto w-full max-w-[1120px] px-4 pt-6 pb-28 md:px-8 md:pt-10 lg:pb-16">{children}</main>
      </div>
      <Suspense fallback={<StudentTabBar pathname={null} />}>
        <StudentTabBarLive />
      </Suspense>
    </div>
  );
}
