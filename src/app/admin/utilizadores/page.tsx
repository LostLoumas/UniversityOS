import Link from "next/link";
import { redirect } from "next/navigation";
import { Search, UserPlus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listUsers, type UserFilter } from "@/lib/dal/admin";
import { Card, EmptyState, PageHeader, Pager, Pill, Segmented } from "@/components/ui";
import { ROLE_LABEL, type Role } from "@/lib/permissions";

export const metadata = { title: "Utilizadores · Administração" };

const FILTERS: { key: UserFilter; label: string }[] = [
  { key: "funcionarios", label: "Funcionários" },
  { key: "estudantes", label: "Estudantes" },
  { key: "por_activar", label: "Por activar" },
  { key: "suspensos", label: "Suspensos" },
];

export default async function UsersPage({ searchParams }: PageProps<"/admin/utilizadores">) {
  const viewer = await requirePermission("admin.utilizadores");
  const sp = await searchParams;
  const filter = (FILTERS.find((f) => f.key === sp.filtro)?.key ?? "funcionarios") as UserFilter;
  const role = typeof sp.papel === "string" && sp.papel in ROLE_LABEL ? (sp.papel as Role) : undefined;
  const q = typeof sp.q === "string" ? sp.q : "";
  const page = Number(typeof sp.pagina === "string" ? sp.pagina : 1) || 1;
  const { rows: users, total, perPage, page: current } = await listUsers(viewer, role === "student" ? "estudantes" : filter, q, role, page);
  const activeFilter = role === "student" ? "estudantes" : filter;
  const pageHref = (n: number) => {
    const params = new URLSearchParams({ filtro: activeFilter });
    if (role) params.set("papel", role);
    if (q) params.set("q", q);
    if (n > 1) params.set("pagina", String(n));
    return `/admin/utilizadores?${params}`;
  };
  if (users.length === 0 && total > 0) redirect(pageHref(Math.ceil(total / perPage)));

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Utilizadores"
        description="Contas de funcionários e estudantes. Os estudantes são registados pela secretaria; aqui pode suspender contas e repor acessos."
        actions={
          <Link href="/admin/utilizadores/novo" className="btn btn-primary">
            <UserPlus size={16} /> Novo utilizador
          </Link>
        }
      />
      <Segmented
        active={activeFilter}
        items={FILTERS.map((f) => ({ key: f.key, label: f.label, href: `/admin/utilizadores?filtro=${f.key}` }))}
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <form role="search" className="relative w-full max-w-sm">
            <input type="hidden" name="filtro" value={activeFilter} />
            <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
            <input name="q" defaultValue={q} placeholder="Nome, email, BI ou n.º de estudante" aria-label="Procurar utilizador" className="field pl-9" />
          </form>
          <p className="text-[13px] text-ink-3">
            {role && role !== "student" && (
              <>
                {ROLE_LABEL[role]} ·{" "}
                <Link href="/admin/utilizadores" className="font-semibold text-rio">
                  limpar
                </Link>{" "}
                ·{" "}
              </>
            )}
            {total} {total === 1 ? "conta" : "contas"}
          </p>
        </div>
        {users.length === 0 ? (
          <EmptyState title="Nenhuma conta encontrada" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Papel</th>
                  <th>N.º</th>
                  <th>Conta</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <Link href={`/admin/utilizadores/${u.id}`} className="font-medium hover:text-rio">
                        {u.fullName}
                      </Link>
                      <span className="block font-mono text-[12px] text-ink-3">{u.email}</span>
                    </td>
                    <td>
                      <span className="text-ink-2">{ROLE_LABEL[u.role]}</span>
                      {u.grants.length > 0 && (
                        <span className="ml-2">
                          <Pill t="rio">+{u.grants.length} {u.grants.length === 1 ? "permissão" : "permissões"}</Pill>
                        </span>
                      )}
                    </td>
                    <td className="font-mono text-[13px] text-ink-2">{u.studentNumber ?? u.staffNumber ?? "—"}</td>
                    <td>
                      {u.status === "suspenso" ? (
                        <Pill t="fail">Suspensa</Pill>
                      ) : u.activated ? (
                        <Pill t="pass">Activa</Pill>
                      ) : (
                        <Pill t="warn">Por activar</Pill>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={current} total={total} perPage={perPage} href={pageHref} />
      </Card>
    </>
  );
}
