import { StaffShell } from "@/components/staff-shell";

/** Authenticated, per-user section: see src/app/academico/layout.tsx. */
export const instant = false;

export default function TesourariaLayout({ children }: LayoutProps<"/tesouraria">) {
  return (
    <StaffShell
      area="Tesouraria"
      areaKey="tesouraria"
      links={[
        {
          href: "/tesouraria",
          label: "Contas",
          exact: true,
          also: "/tesouraria/estudantes",
          perms: ["pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios"],
        },
        { href: "/tesouraria/caixa", label: "Fecho de caixa", perms: ["pagamentos.registar", "tesouraria.relatorios"] },
        { href: "/tesouraria/dividas", label: "Dívidas", perms: ["tesouraria.relatorios"] },
        { href: "/tesouraria/relatorios", label: "Relatórios", perms: ["tesouraria.relatorios"] },
      ]}
    >
      {children}
    </StaffShell>
  );
}
