import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getPublishedPauta } from "@/lib/dal/student";
import { Card, GradeValue, PageHeader, ResultPill } from "@/components/ui";
import { RulesNote } from "@/components/grades-table";
import { PrintButton } from "@/components/print-button";
import { EPOCH_LABEL, formatDateTime } from "@/lib/locale";

export const metadata = { title: "Pauta" };

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export default async function PautaPage({ params }: PageProps<"/estudante/pautas/[id]">) {
  const viewer = await requireRole("student");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const pauta = await getPublishedPauta(viewer, id);
  if (!pauta) notFound();
  const { header, rows, rules, rulesFrozen, visibility } = pauta;

  return (
    <>
      <Link href="/estudante/pautas" className="no-print mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Pautas
      </Link>
      <PageHeader
        eyebrow={`Pauta · ${EPOCH_LABEL[header.epoch]}`}
        title={header.discipline}
        description={`${header.academicYear} · ${header.semester} · Turma ${header.classCode}${
          header.publishedAt ? ` · publicada a ${formatDateTime(header.publishedAt)}` : ""
        }`}
        actions={
          <PrintButton>
            <Printer className="size-4" /> Imprimir
          </PrintButton>
        }
      />
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-academic min-w-[560px]">
            <thead>
              <tr>
                <th>N.º</th>
                <th>{visibility === "nome" ? "Nome" : "Estudante"}</th>
                <th className="text-right">Avaliação</th>
                <th className="text-right">Exame</th>
                <th className="text-right">Final</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.studentId} className={r.isSelf ? "bg-rio-soft/50" : undefined}>
                  <td className="font-mono text-[13px]">{r.number}</td>
                  <td className="text-[14px]">
                    {r.name ?? <span className="text-ink-3">—</span>}
                    {r.isSelf && <span className="ml-2 text-[12px] font-semibold text-rio">(você)</span>}
                  </td>
                  <td className="text-right">
                    <GradeValue value={r.continuous} />
                  </td>
                  <td className="text-right">
                    {r.examAbsent ? <span className="text-ink-3">F</span> : <GradeValue value={r.exam} />}
                  </td>
                  <td className="text-right">
                    <GradeValue value={r.final} className="font-semibold" />
                  </td>
                  <td>
                    <ResultPill result={r.result} excludedForAbsence={r.excludedForAbsence} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <RulesNote rules={rules} frozen={rulesFrozen} />
    </>
  );
}
