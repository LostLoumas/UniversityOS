import Link from "next/link";
import { redirect } from "next/navigation";
import { FileSpreadsheet, RefreshCw, Search, UserPlus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listStudents, type StudentFilter } from "@/lib/dal/registration";
import { Card, EmptyState, PageHeader, Pager, Pill, Segmented } from "@/components/ui";
import { ENROLLMENT_LABEL, formatDate, ordinalYear } from "@/lib/locale";

const FILTERS: { key: StudentFilter; label: string }[] = [
  { key: "todos", label: "Todos" },
  { key: "por_activar", label: "Por activar" },
  { key: "por_renovar", label: "Por renovar" },
  { key: "sem_precedencia", label: "Sem precedência" },
  { key: "inactivos", label: "Suspensos e anulados" },
];

const EMPTY: Record<StudentFilter, string> = {
  todos: "Ainda sem estudantes",
  por_activar: "Todas as contas estão activas",
  por_renovar: "Todas as matrículas estão renovadas",
  sem_precedencia: "Ninguém está inscrito sem as precedências",
  inactivos: "Nenhuma matrícula suspensa, anulada ou concluída",
};

export const metadata = { title: "Estudantes · Área Académica" };

export default async function StudentsPage({ searchParams }: PageProps<"/academico/estudantes">) {
  const viewer = await requirePermission("estudantes.registar");
  const sp = await searchParams;
  const term = typeof sp.q === "string" ? sp.q : "";
  const filter = FILTERS.find((f) => f.key === sp.filtro)?.key ?? "todos";
  const page = Number(typeof sp.pagina === "string" ? sp.pagina : 1) || 1;
  const { rows: students, total, perPage, academicYear, page: current } = await listStudents(viewer, { q: term, filter, page });
  const href = (p: { filtro?: string; pagina?: number }) => {
    const params = new URLSearchParams();
    if (term) params.set("q", term);
    if ((p.filtro ?? filter) !== "todos") params.set("filtro", p.filtro ?? filter);
    if (p.pagina && p.pagina > 1) params.set("pagina", String(p.pagina));
    const s = params.toString();
    return `/academico/estudantes${s ? `?${s}` : ""}`;
  };
  // A page past the end (the list got shorter, or a typed address): go to the last one.
  if (students.length === 0 && total > 0) redirect(href({ pagina: Math.ceil(total / perPage) }));

  return (
    <>
      <PageHeader
        eyebrow="Secretaria académica"
        title="Estudantes"
        description="Registe estudantes um a um ou importe a lista de admitidos. Cada estudante recebe um código para activar a conta."
        actions={
          <>
            <Link href="/academico/estudantes/renovar" className="btn btn-quiet">
              <RefreshCw size={16} /> Renovar matrículas
            </Link>
            <Link href="/academico/estudantes/importar" className="btn btn-quiet">
              <FileSpreadsheet size={16} /> Importar folha
            </Link>
            <Link href="/academico/estudantes/novo" className="btn btn-primary">
              <UserPlus size={16} /> Registar estudante
            </Link>
          </>
        }
      />

      <Segmented active={filter} items={FILTERS.map((f) => ({ key: f.key, label: f.label, href: href({ filtro: f.key }) }))} />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <form role="search" className="relative w-full max-w-sm">
            {filter !== "todos" && <input type="hidden" name="filtro" value={filter} />}
            <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
            <input
              name="q"
              defaultValue={term}
              placeholder="Nome, n.º de estudante ou BI"
              aria-label="Procurar estudante"
              className="field pl-9"
            />
          </form>
          <p className="text-[13px] text-ink-3">
            {total} {total === 1 ? "estudante" : "estudantes"}
            {filter === "por_renovar" && academicYear && (
              <>
                {" "}sem matrícula em {academicYear} ·{" "}
                <Link href="/academico/estudantes/renovar" className="font-semibold text-rio">
                  renovar por turma
                </Link>
              </>
            )}
          </p>
        </div>
        {students.length === 0 ? (
          <EmptyState title={term ? "Nenhum estudante encontrado" : EMPTY[filter]}>
            {term
              ? "Procure pelo nome, pelo n.º de estudante ou pelo BI."
              : filter === "todos"
                ? "Registe o primeiro estudante ou importe a lista de admitidos."
                : null}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic">
              <thead>
                <tr>
                  <th>N.º</th>
                  <th>Nome</th>
                  <th>Curso</th>
                  <th>Turma</th>
                  <th>Conta</th>
                  <th className="text-right">Registado</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.studentId}>
                    <td className="font-mono text-[13px] tabular">{s.studentNumber}</td>
                    <td>
                      <Link href={`/academico/estudantes/${s.studentId}`} className="font-medium hover:text-rio">
                        {s.fullName}
                      </Link>
                      <span className="block font-mono text-[12px] text-ink-3">{s.biNumber}</span>
                    </td>
                    <td className="text-ink-2">
                      {s.course}
                      <span className="block text-[12px] text-ink-3">{ordinalYear(s.yearOfStudy)}</span>
                    </td>
                    <td>{s.classCode ?? <span className="text-ink-3">—</span>}</td>
                    <td>
                      {s.status === "matriculado" || s.status === "inscrito" ? (
                        s.activated ? (
                          <Pill t="pass">Activa</Pill>
                        ) : (
                          <Pill t="warn">Por activar</Pill>
                        )
                      ) : (
                        <Pill t={s.status === "concluido" ? "rio" : "fail"}>{ENROLLMENT_LABEL[s.status]}</Pill>
                      )}
                    </td>
                    <td className="text-right text-[13px] text-ink-3 tabular">{formatDate(s.registeredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={current} total={total} perPage={perPage} href={(n) => href({ pagina: n })} />
      </Card>
    </>
  );
}
