import { StaffShell } from "@/components/staff-shell";

/** Authenticated, per-user section: render on request (see the academic layout). */
export const instant = false;

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <StaffShell
      area="Administração"
      areaKey="admin"
      links={[
        { href: "/admin", label: "Início", exact: true, perms: ["admin.utilizadores"] },
        { href: "/admin/utilizadores", label: "Utilizadores", perms: ["admin.utilizadores"] },
        { href: "/admin/permissoes", label: "Permissões", perms: ["admin.utilizadores"] },
        { href: "/admin/estrutura", label: "Estrutura", perms: ["admin.estrutura"] },
        { href: "/admin/definicoes", label: "Definições", perms: ["admin.definicoes"] },
        { href: "/admin/actividade", label: "Actividade", perms: ["admin.actividade"] },
      ]}
    >
      {children}
    </StaffShell>
  );
}
