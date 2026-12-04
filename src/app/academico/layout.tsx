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
      areaKey="academico"
      links={[
        { href: "/academico", label: "Pautas", exact: true, also: "/academico/pautas", perms: ["pautas.validar", "pautas.publicar"] },
        { href: "/academico/estudantes", label: "Estudantes", perms: ["estudantes.registar"] },
        { href: "/academico/presencas", label: "Presenças", perms: ["presencas.consultar", "presencas.gerir"] },
        { href: "/academico/documentos", label: "Documentos", perms: ["documentos.emitir"] },
        { href: "/academico/horarios", label: "Horários", perms: ["horarios.gerir"] },
        { href: "/academico/propinas", label: "Propinas", perms: ["propinas.editar"] },
        { href: "/academico/regulamento", label: "Regulamentos", perms: ["regulamento.editar"] },
      ]}
    >
      {children}
    </StaffShell>
  );
}
