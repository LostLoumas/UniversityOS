import { StaffShell } from "@/components/staff-shell";

/**
 * Every page here reads the session, so navigations wait on the server for
 * per-user data (with loading.tsx as the visible fallback). Opt out of
 * instant-navigation validation for this authenticated section.
 */
export const instant = false;

export default function LecturerLayout({ children }: LayoutProps<"/docente">) {
  return (
    <StaffShell area="Docente" areaKey="docente" links={[
        { href: "/docente", label: "Pautas", exact: true, also: "/docente/pautas" },
        { href: "/docente/presencas", label: "Presenças" },
        { href: "/docente/horario", label: "Horário" },
      ]}>
      {children}
    </StaffShell>
  );
}
