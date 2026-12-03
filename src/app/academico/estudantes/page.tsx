import Link from "next/link";
import { FileSpreadsheet, Search, UserPlus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { listStudents } from "@/lib/dal/registration";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { formatDate, ordinalYear } from "@/lib/locale";

export const metadata = { title: "Estudantes · Área Académica" };

export default async function StudentsPage({ searchParams }: PageProps<"/academico/estudantes">) {
  const viewer = await requireRole("academic_admin", "institution_admin");
  const { q } = await searchParams;
  const term = typeof q === "string" ? q : "";
  const students = await listStudents(viewer, term);
  const pending = students.filter((s) => !s.activated).length;

  return (
    <>
      <PageHeader
        eyebrow="Secretaria académica"
        title="Estudantes"
        description="Registe estudantes um a um ou importe a lista de admitidos. Cada estudante recebe um código para activar a conta."
        actions={
          <>
            <Link href="/academico/estudantes/importar" className="btn btn-quiet">
              <FileSpreadsheet size={16} /> Importar folha
            </Link>
            <Link href="/academico/estudantes/novo" className="btn btn-primary">
              <UserPlus size={16} /> Registar estudante
            </Link>
          </>
        }
      />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <form role="search" className="relative w-full max-w-sm">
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
            {students.length} {students.length === 1 ? "estudante" : "estudantes"}
            {pending > 0 && <> · {pending} por activar</>}
          </p>
        </div>
        {students.length === 0 ? (
          <EmptyState title={term ? "Nenhum estudante encontrado" : "Ainda sem estudantes"}>
            {term ? "Procure pelo nome, pelo n.º de estudante ou pelo BI." : "Registe o primeiro estudante ou importe a lista de admitidos."}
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
                    <td>{s.activated ? <Pill t="pass">Activa</Pill> : <Pill t="warn">Por activar</Pill>}</td>
                    <td className="text-right text-[13px] text-ink-3 tabular">{formatDate(s.registeredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
