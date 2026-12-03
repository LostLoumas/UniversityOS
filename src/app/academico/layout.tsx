import { StaffShell } from "@/components/staff-shell";

/**
 * Every page here reads the session, so navigations wait on the server for
 * per-user data (with loading.tsx as the visible fallback). Opt out of
 * instant-navigation validation for this authenticated section.
 */
export const instant = false;

export default function AcademicLayout({ children }: LayoutProps<"/academico">) {
  return (
    <StaffShell
      area="Área Académica"
      links={[
        { href: "/academico", label: "Pautas", exact: true, also: "/academico/pautas" },
        { href: "/academico/estudantes", label: "Estudantes" },
        { href: "/academico/propinas", label: "Propinas" },
        { href: "/academico/regulamento", label: "Regulamento" },
      ]}
    >
      {children}
    </StaffShell>
  );
}
