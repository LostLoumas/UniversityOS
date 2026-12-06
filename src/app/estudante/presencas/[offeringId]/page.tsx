import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getMyOfferingAttendance } from "@/lib/dal/attendance";
import { addJustificationFilesAction, removeJustificationFileAction, requestJustificationAction } from "@/app/actions/attendance";
import { DocumentPicker } from "@/components/document-picker";
import { JustificationFiles } from "@/components/justification-files";
import { MAX_FILES } from "@/lib/uploads";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { CountsLine, MarkPill, RateBar, RateFigure, StandingPill } from "@/components/attendance-parts";
import { weekdayName } from "@/components/attendance-tables";
import { allowanceText, hhmm, JUSTIFICATION_LABEL } from "@/lib/attendance";
import { formatDate, formatDateTime } from "@/lib/locale";

export const metadata = { title: "Presenças por disciplina" };

export default async function MyOfferingAttendancePage({ params }: PageProps<"/estudante/presencas/[offeringId]">) {
  const viewer = await requireRole("student");
  const { offeringId } = await params;
  const data = await getMyOfferingAttendance(viewer, offeringId);
  if (!data) notFound();
  const { offering: o, policy, summary, lessons, admitted, allowance } = data;

  return (
    <>
      <Link href="/estudante/presencas" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Presenças
      </Link>
      <PageHeader
        eyebrow={`${o.semester} · Turma ${o.classCode}`}
        title={o.discipline}
        description={o.lecturerName ? `Docente: ${o.lecturerName}` : undefined}
      />

      <Card className="mb-4 px-5 py-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Assiduidade</p>
            <RateFigure rate={summary.rate} standing={summary.standing} className="mt-1 block font-display text-[44px] leading-none font-normal" />
          </div>
          <span className="flex flex-wrap gap-1.5">
            <StandingPill standing={summary.standing} lessons={summary.total} />
            {admitted && <Pill t="rio">Admitido ao exame</Pill>}
          </span>
        </div>
        <div className="mt-4">
          <RateBar rate={summary.rate} minPercent={policy.minPercent} warningPercent={policy.warningPercent} />
        </div>
        <CountsLine summary={summary} className="mt-2" />
        <p className="mt-2 text-[13px] text-ink-2">
          Mínimo para exame: {policy.minPercent}%. Contam como faltas {summary.effectiveAbsences}{" "}
          {summary.effectiveAbsences === 1 ? "aula" : "aulas"}
          {policy.latesPerAbsence > 0 && summary.atraso >= policy.latesPerAbsence && <> (incluindo {Math.floor(summary.atraso / policy.latesPerAbsence)} por atrasos)</>}.
        </p>
        {allowance && (
          <div
            className={`mt-3 rounded-xl px-3 py-2.5 text-[13px] ${
              allowance.left < 0 ? "bg-fail-soft text-fail" : allowance.left <= 1 ? "bg-warn-soft text-warn" : "bg-canvas text-ink-2"
            }`}
          >
            <p className="font-semibold">{allowanceText(allowance, summary.standing)}</p>
            <p className="mt-0.5">
              Até {formatDate(allowance.until)} há {allowance.planned} {allowance.planned === 1 ? "aula prevista" : "aulas previstas"}: {allowance.held} já dadas e{" "}
              {allowance.ahead} pelo horário. Para chegar aos {policy.minPercent}%, pode ter até {allowance.maxAbsences}{" "}
              {allowance.maxAbsences === 1 ? "falta" : "faltas"} no total; tem {summary.effectiveAbsences}.
              {policy.latesPerAbsence > 0 && ` Cada ${policy.latesPerAbsence} atrasos contam como uma falta.`} Já não contam os feriados, as pausas e as aulas canceladas que estão marcados.
            </p>
          </div>
        )}
        {admitted && (
          <p className="mt-2 rounded-xl bg-rio-soft px-3 py-2 text-[13px] text-rio-deep">
            A Secretaria admitiu-o ao exame desta disciplina, apesar das faltas. Continue a ir às aulas.
          </p>
        )}
      </Card>

      <Card>
        <CardHeader title="Aula a aula" subtitle="Da mais recente para a mais antiga. Pode pedir a justificação de uma falta; a Secretaria decide e avisa-o." />
        {lessons.length === 0 ? (
          <EmptyState title="Ainda sem aulas submetidas" />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {lessons.map((l) => (
              <li key={l.sessionId} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {weekdayName(l.sessionDate)}, {formatDate(l.sessionDate)}
                    </p>
                    <p className="text-[12px] text-ink-3 tabular">
                      {hhmm(l.startsAt)}
                      {l.endsAt && `–${hhmm(l.endsAt)}`} · {l.kind === "pratica" ? "Prática" : "Teórica"}
                      {l.topic && <> · {l.topic}</>}
                    </p>
                    {l.fromClass && <p className="mt-1 text-[12px] font-semibold text-rio">Na turma {l.fromClass}, antes de mudar de turma</p>}
                    {l.note && <p className="mt-1 text-[13px] text-ink-2">Observação do docente: {l.note}</p>}
                  </div>
                  <MarkPill status={l.status} />
                </div>

                {l.request && (
                  <div className="mt-3 rounded-xl bg-sunken px-3 py-2 text-[13px]">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">Pedido de justificação</span>
                      <Pill t={l.request.status === "aceite" ? "pass" : l.request.status === "recusada" ? "fail" : "warn"}>
                        {JUSTIFICATION_LABEL[l.request.status]}
                      </Pill>
                      <span className="text-ink-3">enviado {formatDateTime(l.request.requestedAt)}</span>
                    </p>
                    <p className="mt-1 text-ink-2">“{l.request.reason}”</p>
                    <JustificationFiles
                      files={l.request.files}
                      after={
                        l.request.status === "pendente"
                          ? (f) => (
                              <ActionForm
                                action={removeJustificationFileAction.bind(null, f.id)}
                                submitLabel="Retirar"
                                pendingLabel="A retirar…"
                                variant="quiet"
                                confirm={`Retirar ${f.fileName} do pedido?`}
                                footerClassName="[&_.btn]:h-7 [&_.btn]:rounded-lg [&_.btn]:px-2.5 [&_.btn]:text-[12px]"
                              />
                            )
                          : undefined
                      }
                    />
                    {l.request.status === "pendente" && l.request.files.length < MAX_FILES && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[13px] font-semibold text-rio hover:text-rio-deep">
                          {l.request.files.length ? "Juntar outro documento" : "Juntar um documento ao pedido"}
                        </summary>
                        <ActionForm
                          action={addJustificationFilesAction.bind(null, l.request.id)}
                          submitLabel="Juntar ao pedido"
                          pendingLabel="A enviar…"
                          resetOnSuccess
                          className="mt-2 grid gap-3"
                        >
                          <DocumentPicker room={MAX_FILES - l.request.files.length} label="Documento" />
                        </ActionForm>
                      </details>
                    )}
                    {l.request.reviewNote && <p className="mt-1 text-ink-2">Resposta da Secretaria: {l.request.reviewNote}</p>}
                  </div>
                )}

                {l.mayRequest && l.recordId && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[13px] font-semibold text-rio hover:text-rio-deep">
                      {l.request ? "Pedir de novo, com outra justificação" : "Pedir justificação desta falta"}
                    </summary>
                    <ActionForm
                      action={requestJustificationAction.bind(null, l.recordId)}
                      submitLabel="Enviar pedido"
                      pendingLabel="A enviar…"
                      className="mt-3 grid gap-3"
                    >
                      <label className="block">
                        <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo da falta</span>
                        <textarea
                          name="reason"
                          required
                          minLength={10}
                          maxLength={1000}
                          rows={3}
                          className="field h-auto min-h-20 py-2"
                          placeholder="Ex.: consulta médica no centro de saúde."
                        />
                      </label>
                      <DocumentPicker room={MAX_FILES} />
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
