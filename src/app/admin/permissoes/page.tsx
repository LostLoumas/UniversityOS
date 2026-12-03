import Link from "next/link";
import { Check } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listExtraGrants } from "@/lib/dal/admin";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { ALL_PERMISSIONS, PERMISSIONS, ROLE_LABEL, ROLE_PERMISSIONS, STAFF_ROLES, type Permission } from "@/lib/permissions";

export const metadata = { title: "Permissões · Administração" };

export default async function PermissionsPage() {
  const viewer = await requirePermission("admin.utilizadores");
  const extras = await listExtraGrants(viewer);
  const groups = [...new Set(ALL_PERMISSIONS.map((p) => PERMISSIONS[p].group))];

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Permissões"
        description="Cada papel traz um conjunto fixo de permissões. Na conta de cada pessoa pode acrescentar permissões (por exemplo, um docente que valida pautas) ou limitá-la a uma faculdade ou curso."
      />

      <Card className="mb-6">
        <div className="overflow-x-auto">
          <table className="table-academic">
            <thead>
              <tr>
                <th className="min-w-64">Permissão</th>
                {STAFF_ROLES.map((r) => (
                  <th key={r} className="text-center">
                    {ROLE_LABEL[r]}
                  </th>
                ))}
                <th className="text-center">Adicional</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g} group={g} extras={extras} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-[12px] text-ink-3">
          Os estudantes não têm permissões administrativas: acedem apenas ao seu portal. «Gerir utilizadores e permissões» pertence só ao papel de
          administrador e não pode ser concedida individualmente. Quem tem âmbito (uma faculdade ou um curso) só conserva as permissões de pautas,
          registo de estudantes e propinas, e exerce-as apenas dentro desse âmbito.
        </p>
      </Card>

      <Card>
        <CardHeader title="Excepções ao papel" subtitle="Pessoas com permissões adicionais ou com âmbito limitado. Reveja esta lista sempre que alguém muda de funções." />
        {extras.length === 0 ? (
          <EmptyState title="Todos seguem o seu papel, para toda a universidade" />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {extras.map((u) => (
              <li key={u.id}>
                <Link href={`/admin/utilizadores/${u.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 hover:bg-canvas/60">
                  <span className="min-w-48 flex-1">
                    <span className="block font-medium">{u.fullName}</span>
                    <span className="block text-[12px] text-ink-3">
                      {ROLE_LABEL[u.role]}
                      {u.status === "suspenso" && " · conta suspensa"}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {u.scope && <Pill t="warn">Âmbito: {u.scope}</Pill>}
                    {u.grants.map((p) => (
                      <Pill key={p} t="rio">
                        {PERMISSIONS[p as Permission]?.label ?? p}
                      </Pill>
                    ))}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function GroupRows({ group, extras }: { group: string; extras: { grants: string[] }[] }) {
  const perms = ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].group === group);
  return (
    <>
      <tr>
        <td colSpan={STAFF_ROLES.length + 2} className="bg-canvas/60 py-2 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase">
          {group}
        </td>
      </tr>
      {perms.map((p) => {
        const holders = extras.filter((u) => u.grants.includes(p)).length;
        return (
          <tr key={p}>
            <td>
              <span className="block font-medium">{PERMISSIONS[p].label}</span>
              <span className="block text-[12px] text-ink-3">{PERMISSIONS[p].hint}</span>
            </td>
            {STAFF_ROLES.map((r) => (
              <td key={r} className="text-center">
                {ROLE_PERMISSIONS[r].includes(p) ? (
                  <span className="inline-grid size-6 place-items-center rounded-full bg-rio text-white" aria-label="Sim">
                    <Check size={14} strokeWidth={3} />
                  </span>
                ) : (
                  <span className="text-ink-3" aria-label="Não">
                    ·
                  </span>
                )}
              </td>
            ))}
            <td className="text-center text-[13px] tabular text-ink-2">{holders > 0 ? `${holders} ${holders === 1 ? "pessoa" : "pessoas"}` : "—"}</td>
          </tr>
        );
      })}
    </>
  );
}
