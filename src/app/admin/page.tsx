import Link from "next/link";
import { CalendarDays, KeyRound, UserPlus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getAdminOverview, listActivity } from "@/lib/dal/admin";
import { listClassGroups } from "@/lib/dal/structure";
import { ActivityList } from "@/components/activity-list";
import { Card, CardHeader, EmptyState, PageHeader, TextLink } from "@/components/ui";
import { formatDate } from "@/lib/locale";
import { ROLE_LABEL, STAFF_ROLES } from "@/lib/permissions";

export const metadata = { title: "Administração" };

export default async function AdminHome() {
  const viewer = await requirePermission("admin.utilizadores");
  const [o, activity, turmas] = await Promise.all([
    getAdminOverview(viewer),
    listActivity(viewer, { limit: 8 }),
    listClassGroups(viewer),
  ]);
  const unassigned = turmas.groups.filter((g) => g.unassigned > 0 || g.offerings === 0);

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Visão geral"
        description="Quem tem acesso, o período lectivo em curso e o que mudou recentemente."
        actions={
          <Link href="/admin/utilizadores/novo" className="btn btn-primary">
            <UserPlus size={16} /> Novo utilizador
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Pessoas com acesso" action={<TextLink href="/admin/utilizadores">Ver todos</TextLink>} />
            <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4">
              <Tile label="Estudantes" value={o.students} href="/admin/utilizadores?filtro=estudantes" />
              {STAFF_ROLES.map((r) => (
                <Tile key={r} label={ROLE_LABEL[r]} value={o.roles[r] ?? 0} href={`/admin/utilizadores?papel=${r}`} />
              ))}
              <Tile label="Por activar" value={o.pending} href="/admin/utilizadores?filtro=por_activar" tone={o.pending ? "warn" : undefined} />
              <Tile label="Suspensas" value={o.suspended} href="/admin/utilizadores?filtro=suspensos" tone={o.suspended ? "fail" : undefined} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Actividade recente" action={<TextLink href="/admin/actividade">Registo completo</TextLink>} />
            {activity.entries.length ? <ActivityList entries={activity.entries} /> : <EmptyState title="Sem actividade registada" />}
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <p className="eyebrow flex items-center gap-1.5">
              <CalendarDays size={13} /> Período actual
            </p>
            {o.year ? (
              <>
                <p className="mt-2 font-display text-[26px] leading-tight">{o.year.label}</p>
                <p className="text-[14px] text-ink-2">
                  {o.semester
                    ? `${o.semester.label} · ${formatDate(o.semester.startsOn)} a ${formatDate(o.semester.endsOn)}`
                    : "Nenhum semestre marcado como actual"}
                </p>
              </>
            ) : (
              <p className="mt-2 text-[14px] text-ink-2">Ainda não há ano lectivo actual.</p>
            )}
            <div className="mt-4">
              <TextLink href="/admin/estrutura/calendario">Gerir calendário</TextLink>
            </div>
          </Card>

          <Card className="p-5">
            <p className="eyebrow">Por resolver</p>
            <ul className="mt-3 space-y-3 text-[14px]">
              {unassigned.length === 0 && o.pending === 0 && <li className="text-ink-3">Nada pendente.</li>}
              {unassigned.map((g) => (
                <li key={g.group.id}>
                  <Link href={`/admin/estrutura/turmas/${g.group.id}`} className="font-medium hover:text-rio">
                    Turma {g.group.code}
                  </Link>
                  <span className="block text-[12px] text-ink-3">
                    {g.offerings === 0 ? "Sem disciplinas abertas" : `${g.unassigned} disciplinas sem docente`}
                  </span>
                </li>
              ))}
              {o.pending > 0 && (
                <li>
                  <Link href="/admin/utilizadores?filtro=por_activar" className="flex items-center gap-1.5 font-medium hover:text-rio">
                    <KeyRound size={14} /> {o.pending} contas por activar
                  </Link>
                  <span className="block text-[12px] text-ink-3">Receberam código e ainda não entraram.</span>
                </li>
              )}
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}

function Tile({ label, value, href, tone }: { label: string; value: number; href: string; tone?: "warn" | "fail" }) {
  return (
    <Link href={href} className="bg-surface px-5 py-4 transition-colors hover:bg-canvas/60">
      <p className="text-[12px] font-semibold text-ink-3">{label}</p>
      <p className={`mt-1 text-[26px] font-semibold tabular ${tone === "warn" ? "text-warn" : tone === "fail" ? "text-fail" : "text-ink"}`}>
        {value}
      </p>
    </Link>
  );
}
