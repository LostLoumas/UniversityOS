import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { listActivity } from "@/lib/dal/admin";
import { AUDIT_GROUPS, type AuditGroup } from "@/lib/audit";
import { ActivityList } from "@/components/activity-list";
import { Card, EmptyState, PageHeader, Segmented } from "@/components/ui";

export const metadata = { title: "Actividade · Administração" };

export default async function ActivityPage({ searchParams }: PageProps<"/admin/actividade">) {
  const viewer = await requirePermission("admin.actividade");
  const sp = await searchParams;
  const group = typeof sp.grupo === "string" && sp.grupo in AUDIT_GROUPS ? (sp.grupo as AuditGroup) : null;
  const before = typeof sp.antes === "string" && !Number.isNaN(Date.parse(sp.antes)) ? new Date(sp.antes) : null;
  const { entries, more } = await listActivity(viewer, { group, before, limit: 60 });
  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(group ? { grupo: group } : {}), ...extra });
    return `/admin/actividade${p.size ? `?${p}` : ""}`;
  };

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Actividade"
        description="Registo permanente de entradas, contas, permissões, registos de estudantes, pautas, pagamentos, estrutura e definições. Nada aqui pode ser apagado ou editado."
      />
      <Segmented
        active={group ?? "tudo"}
        items={[
          { key: "tudo", label: "Tudo", href: "/admin/actividade" },
          ...(Object.entries(AUDIT_GROUPS) as [AuditGroup, { label: string }][]).map(([k, g]) => ({
            key: k,
            label: g.label,
            href: `/admin/actividade?grupo=${k}`,
          })),
        ]}
      />
      <Card>
        {entries.length === 0 ? (
          <EmptyState title="Sem registos" />
        ) : (
          <>
            <ActivityList entries={entries} />
            <div className="flex justify-between border-t border-line px-5 py-3 text-[13px]">
              {before ? (
                <Link href={qs({})} className="font-semibold text-rio">
                  ← Mais recentes
                </Link>
              ) : (
                <span />
              )}
              {more && (
                <Link href={qs({ antes: entries.at(-1)!.at.toISOString() })} className="font-semibold text-rio">
                  Mais antigos →
                </Link>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}
