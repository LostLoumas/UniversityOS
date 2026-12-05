import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getOfferingAttendance } from "@/lib/dal/attendance";
import { createLessonAction } from "@/app/actions/attendance";
import { cancelLessonAction } from "@/app/actions/calendar";
import { CANCEL_LABELS } from "@/components/lesson-calendar";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { LessonsTable, RosterSummary, weekdayName } from "@/components/attendance-tables";
import { formatDate } from "@/lib/locale";
import { hhmm } from "@/lib/attendance";

export const metadata = { title: "Presenças da turma · Docente" };

export default async function LecturerOfferingPage({ params, searchParams }: PageProps<"/docente/presencas/[offeringId]">) {
  const viewer = await requireRole("lecturer");
  const { offeringId } = await params;
  const feito = (await searchParams).feito === "aula-cancelada";
  const data = await getOfferingAttendance(viewer, offeringId);
  if (!data || data.access !== "docente") notFound();
  const { offering: o, policy, sessions, roster, slots, missing, today } = data;
  const action = createLessonAction.bind(null, o.offeringId);
  const atRisk = roster.filter((r) => r.summary.standing !== "regular").length;
  const firstSlot = slots[0];

  return (
    <>
      <Link href="/docente/presencas" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Presenças
      </Link>
      <PageHeader
        eyebrow={`${o.course} · ${o.academicYear} · ${o.semester}`}
        title={o.discipline}
        description={
          <>
            Turma {o.classCode} · {roster.length} estudantes · Mínimo de {policy.minPercent}% para exame
            {atRisk > 0 && (
              <>
                {" "}
                · <span className="font-semibold text-fail">{atRisk === 1 ? "1 estudante em risco" : `${atRisk} estudantes em risco`}</span>
              </>
            )}
          </>
        }
      />

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          Registado que essa aula não houve. Deixa de ser pedida e não conta como aula dada.
        </p>
      )}

      {missing.length > 0 && (
        <Card className="mb-4">
          <CardHeader
            title="Aulas do horário sem presenças"
            subtitle="Das últimas duas semanas. Abra a folha da aula para marcar quem esteve; se não houve aula, diga porquê."
          />
          <ul className="divide-y divide-line border-t border-line">
            {missing.map((m) => (
              <li key={`${m.date} ${m.startsAt}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {m.date === today ? "Hoje" : weekdayName(m.date)}, {formatDate(m.date)}
                  </p>
                  <p className="text-[12px] text-ink-3 tabular">
                    {m.startsAt}–{m.endsAt} · {m.kind === "pratica" ? "Prática" : "Teórica"}
                  </p>
                </div>
                <ActionForm action={action} submitLabel="Abrir folha de presenças" pendingLabel="A abrir…" variant="quiet">
                  <input type="hidden" name="date" value={m.date} />
                  <input type="hidden" name="startsAt" value={m.startsAt} />
                  <input type="hidden" name="endsAt" value={m.endsAt} />
                  <input type="hidden" name="kind" value={m.kind} />
                </ActionForm>
                <details className="group w-full">
                  <summary className="cursor-pointer list-none text-[13px] font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
                    Não houve aula?
                  </summary>
                  <ActionForm
                    action={cancelLessonAction.bind(null, `/docente/presencas/${o.offeringId}`)}
                    submitLabel="Registar que não houve aula"
                    pendingLabel="A registar…"
                    variant="quiet"
                    fieldLabels={CANCEL_LABELS}
                    className="mt-2 flex flex-wrap items-end gap-3"
                  >
                    <input type="hidden" name="slotId" value={m.slotId} />
                    <input type="hidden" name="date" value={m.date} />
                    <FormField label="Motivo" className="min-w-[240px] flex-1">
                      <input name="reason" required minLength={5} maxLength={200} placeholder="Ex.: falta de energia no edifício" className="field" />
                    </FormField>
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-4">
        <details className="group" open={missing.length === 0}>
          <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <span>
              <span className="block text-[15px] font-semibold text-ink">Registar uma aula</span>
              <span className="mt-0.5 block text-[13px] text-ink-3">Fora do horário, reposição ou aula extra. Só aulas que já aconteceram.</span>
            </span>
            <span className="text-[13px] font-semibold text-rio group-open:hidden">Abrir</span>
          </summary>
          <ActionForm action={action} submitLabel="Abrir folha de presenças" pendingLabel="A abrir…" className="grid gap-4 border-t border-line px-5 py-5">
            <div className="grid gap-4 sm:grid-cols-4">
              <FormField label="Data">
                <input type="date" name="date" required className="field" defaultValue={today} max={today} min={o.semesterStart} />
              </FormField>
              <FormField label="Início">
                <input type="time" name="startsAt" required className="field" defaultValue={firstSlot ? hhmm(firstSlot.startsAt) : "08:00"} />
              </FormField>
              <FormField label="Fim" required={false}>
                <input type="time" name="endsAt" className="field" defaultValue={firstSlot ? hhmm(firstSlot.endsAt) : ""} />
              </FormField>
              <FormField label="Tipo">
                <select name="kind" className="field" defaultValue={firstSlot?.kind ?? "teorica"}>
                  <option value="teorica">Teórica</option>
                  <option value="pratica">Prática</option>
                </select>
              </FormField>
            </div>
            <FormField label="Sumário" required={false} hint="O que foi dado na aula. Pode preencher depois.">
              <input name="topic" maxLength={500} className="field" />
            </FormField>
          </ActionForm>
        </details>
      </Card>

      <Card className="mb-4">
        <CardHeader title="Aulas" subtitle="Rascunhos só o docente vê. Uma aula submetida conta para a assiduidade e o estudante vê-a no portal." />
        <LessonsTable lessons={sessions} hrefBase="/docente/presencas/aulas" empty="Ainda não registou aulas nesta turma." />
      </Card>

      <Card>
        <CardHeader
          title="Estudantes"
          subtitle={`Contam só as aulas submetidas. ${policy.latesPerAbsence > 0 ? `${policy.latesPerAbsence} atrasos contam como uma falta. ` : ""}Faltas justificadas não contam.${
            data.ahead
              ? ` Faltam ${data.ahead.ahead === 1 ? "1 aula" : `${data.ahead.ahead} aulas`} pelo horário até ${formatDate(data.ahead.until)}: "Pode faltar a mais" conta com elas.`
              : ""
          }`}
        />
        <RosterSummary roster={roster} minPercent={policy.minPercent} warningPercent={policy.warningPercent} />
      </Card>
    </>
  );
}
