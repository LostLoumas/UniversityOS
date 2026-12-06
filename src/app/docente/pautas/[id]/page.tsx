import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getSheetDetail, WorkflowError } from "@/lib/dal/grade-workflow";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { AuditLog, WorkflowTrack } from "@/components/sheet-parts";
import { RulesNote } from "@/components/grades-table";
import { EPOCH_LABEL } from "@/lib/locale";
import { feeOwed } from "@/lib/recurso-fee";
import { GradeEntry } from "./grade-entry";

export const metadata = { title: "Lançar notas" };

export default async function LecturerSheetPage({ params }: PageProps<"/docente/pautas/[id]">) {
  const viewer = await requireRole("lecturer");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const detail = await getSheetDetail(viewer, id).catch((e) => {
    if (e instanceof WorkflowError) notFound();
    throw e;
  });
  const { sheet, meta, roster, audit, scheme, resitFees } = detail;
  const editable = sheet.status === "rascunho" || sheet.status === "devolvida";
  const rosterRows = roster.map((r) => ({
    studentId: r.studentId,
    number: r.number,
    name: r.name,
    continuous: r.grade?.continuous ?? null,
    exam: r.grade?.exam ?? null,
    examAbsent: r.grade?.examAbsent ?? false,
    excludedForAbsence: r.excludedForAbsence,
    attendanceRate: r.attendanceRate,
    admittedDespiteAbsences: r.admittedDespiteAbsences,
    feeOwed: Boolean(resitFees?.fees.get(r.studentId) && feeOwed(resitFees.fees.get(r.studentId)!.state)),
    // Required first, and nothing entered yet: only the absence until the student pays.
    examLocked: Boolean(resitFees?.required && resitFees.fees.get(r.studentId) && feeOwed(resitFees.fees.get(r.studentId)!.state) && r.grade?.exam == null),
  }));
  const excludedCount = roster.filter((r) => r.excludedForAbsence).length;
  // Remount the form whenever saved data changes on the server.
  const version =
    roster.map((r) => `${r.grade?.continuous}:${r.grade?.exam}:${r.grade?.examAbsent}:${r.excludedForAbsence}`).join("|") + sheet.status;

  return (
    <>
      <Link href="/docente" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Pautas
      </Link>
      <PageHeader
        eyebrow={`${meta.course} · ${meta.year} · ${meta.semester}`}
        title={meta.discipline}
        description={`Turma ${meta.classCode} · ${EPOCH_LABEL[sheet.epoch]} · ${roster.length} estudantes · ${scheme.name}`}
      />
      <div className="mb-4">
        <WorkflowTrack status={sheet.status} />
      </div>
      {sheet.status === "devolvida" && sheet.returnReason && (
        <div className="rise mb-4 rounded-[14px] border border-fail/20 bg-fail-soft px-4 py-3 text-[14px] text-fail">
          <b>Devolvida pela área académica:</b> {sheet.returnReason}
        </div>
      )}
      {!editable && (
        <p className="mb-4 text-[14px] text-ink-2">
          Esta pauta já foi submetida. Para corrigir uma nota, peça à área académica que a devolva.
        </p>
      )}
      {editable && excludedCount > 0 && (
        <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
          {excludedCount === 1 ? "1 estudante está" : `${excludedCount} estudantes estão`} abaixo do mínimo de presenças e{" "}
          {excludedCount === 1 ? "fica excluído" : "ficam excluídos"} do exame. Se a Secretaria aceitar justificações de faltas, a
          exclusão é revista automaticamente.
        </p>
      )}
      <Card className="overflow-hidden">
        <GradeEntry key={version} sheetId={sheet.id} roster={rosterRows} rules={scheme.rules} editable={editable} epoch={sheet.epoch} />
      </Card>
      {sheet.epoch !== "normal" && (
        <p className="mb-4 rounded-[14px] border border-line bg-canvas px-4 py-3 text-[14px] text-ink-2">
          Na {EPOCH_LABEL[sheet.epoch].toLowerCase()} estão só os estudantes admitidos. Lance a nota do exame (ou a falta); a avaliação contínua é a da época normal.
        </p>
      )}
      <RulesNote rules={scheme.rules} frozen={scheme.frozen} epoch={sheet.epoch} name={scheme.name} />

      <Card className="mt-6">
        <CardHeader title="Histórico de alterações" subtitle="Cada lançamento, alteração e mudança de estado fica registada." />
        <div className="px-6 pb-6">
          <AuditLog entries={audit} />
        </div>
      </Card>
    </>
  );
}
