import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getEspecialAdmissions, getResitOptions, getSheetDetail, WorkflowError } from "@/lib/dal/grade-workflow";
import { ESPECIAL_REASONS } from "@/lib/especial";
import { EspecialAdmit, EspecialRemove, EspecialRemoved } from "./especial-admit";
import { Card, CardHeader, GradeValue, PageHeader, ResultPill, Stat } from "@/components/ui";
import { AuditLog, WorkflowTrack } from "@/components/sheet-parts";
import { RecursoFeeNote, RecursoWaive, RecursoWithdrawFor, RecursoWithdrawn } from "@/components/recurso-fee";
import { requiredList } from "@/lib/precedences";
import { feeOwed, RESIT_FEE_NAME } from "@/lib/recurso-fee";
import { GradeRuler } from "@/components/grade-ruler";
import { RulesNote } from "@/components/grades-table";
import { computeFor, isPassing } from "@/lib/grading";
import { formatRate } from "@/lib/attendance";
import { EPOCH_LABEL, formatDateTime } from "@/lib/locale";
import { ReviewActions } from "./review-actions";
import { ResitPanel } from "./resit-panel";
import { listRooms } from "@/lib/dal/timetable";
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
  const { sheet, meta, roster, audit, scheme, resitFees, withoutPrecedence } = detail;
  const rules = scheme.rules;
  const especial = sheet.epoch === "especial" ? await getEspecialAdmissions(viewer, sheet.id) : null;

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
  const unpaid = resitFees ? [...resitFees.fees.values()].filter((f) => feeOwed(f.state)).length : 0;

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

      {unpaid > 0 && sheet.status !== "publicada" && (
        <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
          {unpaid === 1 ? "1 estudante ainda não pagou" : `${unpaid} estudantes ainda não pagaram`} a {RESIT_FEE_NAME[sheet.epoch === "especial" ? "especial" : "recurso"]}.{" "}
          {resitFees?.required
            ? "Até pagarem, o docente só lhes pode lançar a falta, e a pauta não é submetida nem validada com um exame por pagar."
            : "Estão assinalados na pauta; o portal não impede o docente de lançar o exame, nem a validação."}
        </p>
      )}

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
                    <td className="min-w-52 text-[14px]">
                      {r.name}
                      {r.excludedForAbsence && r.attendanceRate !== null && (
                        <span className="block text-[12px] text-fail">{formatRate(r.attendanceRate)} de presenças</span>
                      )}
                      {r.admittedDespiteAbsences && <span className="block text-[12px] text-rio">Admitido ao exame apesar das faltas</span>}
                      {especial && <EspecialReason admission={especial.reasons.get(r.studentId)} />}
                      {resitFees && <RecursoFeeNote fee={resitFees.fees.get(r.studentId)} exempt={resitFees.exempt.get(r.studentId)} />}
                      {withoutPrecedence.has(r.studentId) && (
                        <span className="block text-[12px] text-warn" title={`Falta ${requiredList(withoutPrecedence.get(r.studentId)!)}`}>
                          <span className="font-semibold">Sem precedência:</span> {withoutPrecedence.get(r.studentId)!.map((m) => m.code).join(", ")}
                        </span>
                      )}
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
      {especial && especial.addable.length > 0 && <EspecialAdmit sheetId={sheet.id} candidates={especial.addable} />}
      {especial && especial.removable.length > 0 && <EspecialRemove sheetId={sheet.id} students={especial.removable} />}
      {especial && especial.removed.length > 0 && <EspecialRemoved removed={especial.removed} />}
      {sheet.epoch === "recurso" && resitFees && resitFees.withdrawable.length > 0 && can(viewer, "pautas.validar") && (
        <RecursoWithdrawFor sheetId={sheet.id} students={resitFees.withdrawable} />
      )}
      {resitFees && resitFees.waivable.length > 0 && can(viewer, "pautas.validar") && <RecursoWaive sheetId={sheet.id} students={resitFees.waivable} />}
      {sheet.epoch === "recurso" && resitFees && resitFees.withdrawn.length > 0 && (
        <RecursoWithdrawn
          sheetId={sheet.id}
          withdrawn={resitFees.withdrawn.map((w) => ({ ...w, readmittable: w.readmittable && can(viewer, "pautas.validar") }))}
        />
      )}
      <RulesNote rules={rules} frozen={scheme.frozen} epoch={sheet.epoch} name={scheme.name} />
      {sheet.epoch === "normal" && sheet.status === "publicada" && can(viewer, "pautas.validar") && (
        <ResitOptions viewer={viewer} sheetId={sheet.id} />
      )}
    </>
  );
}

async function ResitOptions({ viewer, sheetId }: { viewer: Parameters<typeof getResitOptions>[0]; sheetId: string }) {
  const options = await getResitOptions(viewer, sheetId);
  if (!options) return null;
  // Rooms for the exam, when it can be set as a resit opens.
  const needsExam = options.canSetExam && ((!options.recurso.sheet && !options.recurso.examAt) || (!options.especial.sheet && !options.especial.examAt));
  const rooms = needsExam ? await listRooms(viewer) : [];
  return <ResitPanel sheetId={sheetId} options={options} rooms={rooms} />;
}

/** Why the student sits the época especial, as the Secretaria recorded it. */
function EspecialReason({ admission }: { admission?: { reason: keyof typeof ESPECIAL_REASONS; note: string | null; grantedBy: string; grantedAt: Date } }) {
  if (!admission) return <span className="block text-[12px] text-ink-3">Motivo da admissão não registado</span>;
  return (
    <span className="block text-[12px] text-ink-2" title={`Admitido(a) por ${admission.grantedBy} a ${formatDateTime(admission.grantedAt)}`}>
      <span className="font-semibold text-rio">{ESPECIAL_REASONS[admission.reason].label}</span>
      {admission.note && <> · {admission.note}</>}
    </span>
  );
}
