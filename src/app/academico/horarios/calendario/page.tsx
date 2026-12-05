import { requirePermission } from "@/lib/auth";
import { getCalendar } from "@/lib/dal/calendar";
import { addBreakAction, removeBreakAction } from "@/app/actions/calendar";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { CancelLessonForm, CancelledLessons } from "@/components/lesson-calendar";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { BREAK_KIND_LABEL, breakDates } from "@/lib/calendar";
import { formatDate, WEEKDAYS } from "@/lib/locale";
import { weekdayOfDate } from "@/lib/timetable";
import { TimetableTabs } from "../fields";

export const metadata = { title: "Calendário de aulas · Horários e provas" };

const DONE: Record<string, string> = {
  "dia-marcado": "Registado. As aulas desses dias deixam de contar como aulas por dar e de ser pedidas aos docentes.",
  "dia-retirado": "Retirado. As aulas desses dias voltam a acontecer como no horário.",
  "aula-cancelada": "Aula cancelada. Se ainda estava para vir, os estudantes e o docente foram avisados.",
  "aula-reposta": "A aula volta a realizar-se. Os estudantes e o docente foram avisados.",
};

const BACK = "/academico/horarios/calendario";
const BREAK_LABELS = {
  startsOn: "Primeiro dia",
  endsOn: "Último dia",
  label: "Motivo",
  kind: "Tipo",
  facultyId: "Para",
};

const days = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

export default async function LessonCalendarPage({ searchParams }: PageProps<"/academico/horarios/calendario">) {
  const viewer = await requirePermission("horarios.gerir");
  const params = await searchParams;
  const data = await getCalendar(viewer);
  const feito = typeof params.feito === "string" ? DONE[params.feito] : undefined;
  const ahead = data.breaks.filter((b) => !b.past);
  const past = data.breaks.filter((b) => b.past);

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Horários e provas"
        description="Os dias sem aulas (feriados e pausas lectivas) e as aulas canceladas. Nesses dias não se pedem presenças, não se marcam provas e as aulas não contam para as faltas que cada estudante ainda pode dar. Os estudantes vêem-nos no horário e são avisados de cada aula cancelada."
      />
      <TimetableTabs current="calendario" />

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Dias sem aulas"
              subtitle={`${data.academicYear ? `Ano lectivo ${data.academicYear}` : "De hoje em diante"}${data.scoped ? " · da universidade e da sua faculdade" : ""}`}
            />
            {data.breaks.length === 0 ? (
              <EmptyState title="Nenhum dia sem aulas marcado">Marque os feriados e as pausas do ano para que não contem como aulas.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-academic min-w-[560px]">
                  <thead>
                    <tr>
                      <th>Quando</th>
                      <th>Motivo</th>
                      <th>Para</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {[...ahead, ...past].map((b) => (
                      <tr key={b.id} className={b.past ? "text-ink-3" : undefined}>
                        <td className="align-top whitespace-nowrap">
                          <span className="font-medium tabular">{breakDates(b)}</span>
                          <span className="block text-[12px] text-ink-3">
                            {b.days === 1 ? (WEEKDAYS[weekdayOfDate(b.startsOn)] ?? "Domingo") : days(b.days)}
                            {b.past && " · passou"}
                          </span>
                        </td>
                        <td className="align-top">
                          {b.label}
                          <span className="mt-0.5 block">
                            <Pill t={b.kind === "feriado" ? "rio" : b.kind === "pausa" ? "warn" : "neutral"}>{BREAK_KIND_LABEL[b.kind]}</Pill>
                          </span>
                        </td>
                        <td className="align-top text-[13px]">{b.faculty ?? "Toda a universidade"}</td>
                        <td className="text-right align-top">
                          {b.mayEdit && !b.past && (
                            <ActionForm
                              action={removeBreakAction.bind(null, b.id)}
                              submitLabel="Retirar"
                              pendingLabel="…"
                              variant="quiet"
                              confirm={`Retirar ${breakDates(b)} (${b.label})? As aulas desses dias voltam a acontecer como no horário.`}
                              className="[&_.btn]:px-2 [&_.btn]:py-0.5 [&_.btn]:text-[12px]"
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Aulas canceladas" subtitle="De hoje em diante, pelos docentes ou pela Secretaria." />
            {data.cancelled.length === 0 ? (
              <EmptyState title="Nenhuma aula cancelada" />
            ) : (
              <CancelledLessons items={data.cancelled} back={BACK} today={data.today} />
            )}
          </Card>
        </div>

        <div className="space-y-4 self-start">
          <Card>
            <CardHeader title="Marcar dias sem aulas" subtitle="Um feriado, uma pausa lectiva ou um dia em que a universidade fecha." />
            <ActionForm
              key={data.breaks.length}
              action={addBreakAction}
              submitLabel="Marcar"
              pendingLabel="A verificar…"
              fieldLabels={BREAK_LABELS}
              className="grid grid-cols-2 gap-4 px-5 pb-5"
              footerClassName="col-span-2"
            >
              <FormField label="Primeiro dia" className="col-span-2 sm:col-span-1">
                <input name="startsOn" type="date" required className="field" />
              </FormField>
              <FormField label="Último dia" required={false} hint="Vazio: só um dia." className="col-span-2 sm:col-span-1">
                <input name="endsOn" type="date" className="field" />
              </FormField>
              <FormField label="Motivo" className="col-span-2">
                <input name="label" required minLength={3} maxLength={80} placeholder="Ex.: Dia da Independência Nacional" className="field" />
              </FormField>
              <FormField label="Tipo" className="col-span-2 sm:col-span-1">
                <select name="kind" defaultValue="feriado" className="field">
                  {Object.entries(BREAK_KIND_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Para" className="col-span-2 sm:col-span-1">
                <select name="facultyId" defaultValue={data.scoped ? (data.faculties[0]?.id ?? "") : ""} className="field">
                  {!data.scoped && <option value="">Toda a universidade</option>}
                  {data.faculties.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </FormField>
            </ActionForm>
          </Card>

          <Card>
            <CardHeader title="Cancelar uma aula" subtitle="Uma aula do horário que não acontece num dia. Os estudantes e o docente são avisados." />
            {data.slots.length === 0 ? (
              <EmptyState title="Sem aulas no horário deste semestre" />
            ) : (
              <CancelLessonForm slots={data.slots} back={BACK} formKey={data.cancelled.length} today={data.today} />
            )}
          </Card>
          <p className="px-1 text-[12px] text-ink-3">
            Hoje é {formatDate(data.today)}. Um dia com aulas já registadas ou com uma prova não pode ficar sem aulas: mude primeiro a prova ou corrija as
            presenças.
          </p>
        </div>
      </div>
    </>
  );
}
