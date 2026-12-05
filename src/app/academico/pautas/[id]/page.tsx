import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getResitOptions, getSheetDetail, WorkflowError } from "@/lib/dal/grade-workflow";
import { Card, CardHeader, GradeValue, PageHeader, ResultPill, Stat } from "@/components/ui";
import { AuditLog, WorkflowTrack } from "@/components/sheet-parts";
import { GradeRuler } from "@/components/grade-ruler";
import { RulesNote } from "@/components/grades-table";
import { computeFor, isPassing } from "@/lib/grading";
import { formatRate } from "@/lib/attendance";
import { EPOCH_LABEL, formatDateTime } from "@/lib/locale";
import { ReviewActions } from "./review-actions";
import { ResitPanel } from "./resit-panel";
import { can } from "@/lib/permissions";

export const metadata = { title: "Rever pauta" };

export default async function ReviewSheetPage({ params }: PageProps<"/academico/pautas/[id]">) {
  const viewer = await requirePermission("pautas.validar", "pautas.publicar");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const detail = await getSheetDetail(viewer, id).catch((e) => {
    if (e instanceof WorkflowError) notFound();
    throw e;
  });
  const { sheet, meta, roster, audit, scheme } = detail;
  const rules = scheme.rules;

  // Recompute with the rules the pauta is judged by (the regulation in force until validation, then the ones frozen on it)
  // and the attendance in force, so reviewers see exactly what will be published.
  const rows = roster.map((r) => {
    const o = computeFor(
      sheet.epoch,
      {
        continuous: r.grade?.continuous ?? null,
        exam: r.grade?.exam ?? null,
        examAbsent: r.grade?.examAbsent ?? false,
        excludedForAbsence: r.excludedForAbsence,
      },
      rules,
    );
    return { ...r, outcome: o };
  });
  const excludedCount = rows.filter((r) => r.excludedForAbsence).length;
  const graded = rows.filter((r) => r.outcome.final !== null);
  const passed = rows.filter((r) => isPassing(r.outcome.result)).length;
  const avg = graded.length ? graded.reduce((s, r) => s + (r.outcome.final ?? 0), 0) / graded.length : null;
  const corrections = audit.filter((a) => a.entry.action === "alteracao").length;

  return (
    <>
      <Link href="/academico" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Pautas
      </Link>
      <PageHeader
        eyebrow={`${meta.course} · ${meta.year} · ${meta.semester}`}
        title={meta.discipline}
        description={`Turma ${meta.classCode} · ${EPOCH_LABEL[sheet.epoch]} · Docente: ${meta.lecturer ?? "—"}`}
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <WorkflowTrack status={sheet.status} />
        <ReviewActions
          sheetId={sheet.id}
          status={sheet.status}
          canValidate={can(viewer, "pautas.validar")}
          canPublish={can(viewer, "pautas.publicar")}
        />
      </div>

      <Card className="mb-4 grid grid-cols-2 gap-5 p-5 md:grid-cols-4">
        <Stat
          label="Estudantes"
          value={rows.length}
          hint={`${graded.length} com nota final${excludedCount ? ` · ${excludedCount} excluído${excludedCount === 1 ? "" : "s"} por faltas` : ""}`}
        />
        <Stat
          label="Aprovação"
          value={rows.length ? `${Math.round((passed / rows.length) * 100)}%` : "—"}
          hint={`${passed} aprovados`}
        />
        <Stat label="Média da turma" value={avg === null ? "—" : avg.toFixed(1).replace(".", ",")} />
        <Stat
          label="Correcções"
          value={corrections}
          hint={sheet.submittedAt ? `Submetida a ${formatDateTime(sheet.submittedAt)}` : "Ainda não submetida"}
        />
      </Card>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table-academic min-w-[620px]">
              <thead>
                <tr>
                  <th>N.º</th>
                  <th>Estudante</th>
                  <th className="text-right">{sheet.epoch === "normal" ? "Avaliação" : "Avaliação (normal)"}</th>
                  <th className="text-right">{sheet.epoch === "normal" ? "Exame" : `Exame (${sheet.epoch})`}</th>
                  <th className="text-right">Final</th>
                  <th className="w-[120px]" aria-label="Régua" />
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.studentId}>
                    <td className="font-mono text-[13px]">{r.number}</td>
                    <td className="text-[14px]">
                      {r.name}
                      {r.excludedForAbsence && r.attendanceRate !== null && (
                        <span className="block text-[12px] text-fail">{formatRate(r.attendanceRate)} de presenças</span>
                      )}
                      {r.admittedDespiteAbsences && <span className="block text-[12px] text-rio">Admitido ao exame apesar das faltas</span>}
                    </td>
                    <td className="text-right">
                      <GradeValue value={r.grade?.continuous ?? null} />
                    </td>
                    <td className="text-right">
                      {r.grade?.examAbsent ? <span className="text-ink-3">F</span> : <GradeValue value={r.grade?.exam ?? null} />}
                    </td>
                    <td className="text-right">
                      <GradeValue value={r.outcome.final} className="font-semibold" />
                    </td>
                    <td>
                      <GradeRuler value={r.outcome.final} passMark={rules.passMark} scaleMin={rules.scaleMin} scaleMax={rules.scaleMax} />
                    </td>
                    <td>
                      <ResultPill result={r.outcome.result} excludedForAbsence={r.excludedForAbsence} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="self-start">
          <CardHeader title="Histórico de alterações" subtitle="Responsável, data e motivo de cada alteração." />
          <div className="max-h-[560px] overflow-y-auto px-6 pb-6">
            <AuditLog entries={audit} />
          </div>
        </Card>
      </div>
      <RulesNote rules={rules} frozen={scheme.frozen} epoch={sheet.epoch} name={scheme.name} />
      {sheet.epoch === "normal" && sheet.status === "publicada" && can(viewer, "pautas.validar") && (
        <ResitOptions viewer={viewer} sheetId={sheet.id} />
      )}
    </>
  );
}

async function ResitOptions({ viewer, sheetId }: { viewer: Parameters<typeof getResitOptions>[0]; sheetId: string }) {
  const options = await getResitOptions(viewer, sheetId);
  return options ? <ResitPanel sheetId={sheetId} options={options} /> : null;
}
