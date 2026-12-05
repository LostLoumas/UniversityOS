import { Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getTeachingTimetable, liveSemesters } from "@/lib/dal/timetable";
import { getMyLessonCalendar } from "@/lib/dal/calendar";
import { BreakList, CancelLessonForm, CancelledLessons } from "@/components/lesson-calendar";
import { cancelledNote, nextLessonGap } from "@/lib/calendar";
import { addMyUnavailabilityAction, removeUnavailabilityAction } from "@/app/actions/timetable";
import { ActionForm } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { PrintableTimetable } from "@/components/printable-timetable";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { EPOCH_LABEL, formatDate, formatLongDate, formatTime, dateParts, weekdayInLuanda, WEEKDAYS } from "@/lib/locale";
import { EXAM_KIND_LABEL, LESSON_KIND_LABEL } from "@/lib/timetable";
import { PERIOD_LABELS, PeriodFields } from "@/app/academico/horarios/fields";

export const metadata = { title: "Horário · Docente" };

const DONE: Record<string, string> = {
  "indisponibilidade-marcada": "Registado. A Secretaria não poderá marcar-lhe provas nem vigilâncias nesse período, nem aulas semanais se for todas as semanas.",
  "indisponibilidade-removida": "Retirado. Volta a poder ter aulas nesse período.",
  "aula-cancelada": "Aula cancelada. Se ainda estava para vir, os estudantes foram avisados.",
  "aula-reposta": "A aula volta a realizar-se. Os estudantes foram avisados.",
};

export default async function LecturerTimetablePage({ searchParams }: PageProps<"/docente/horario">) {
  const viewer = await requireRole("lecturer");
  const params = await searchParams;
  const [{ institution, semester, slots, exams, periods }, semesters, calendar] = await Promise.all([
    getTeachingTimetable(viewer),
    liveSemesters(viewer),
    getMyLessonCalendar(viewer),
  ]);
  const canceladas = typeof params.canceladas === "string" ? Number.parseInt(params.canceladas, 10) : NaN;
  const feito =
    typeof params.feito === "string" && DONE[params.feito]
      ? `${DONE[params.feito]}${Number.isNaN(canceladas) ? "" : ` ${cancelledNote(canceladas)}`}`
      : undefined;
  const facultyOf = new Map(calendar.slots.map((x) => [x.id, x.facultyId]));
  const today = weekdayInLuanda();
  const days = [1, 2, 3, 4, 5, 6].filter((d) => d <= 5 || slots.some((x) => x.weekday === d) || periods.some((p) => p.weekday === d && !p.onDate));

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          eyebrow={semester ? `${semester.academicYear} · ${semester.label}` : "Horário"}
          title="O seu horário"
          description="As suas aulas da semana em todas as turmas, as provas das suas disciplinas, as que vigia e os períodos em que não pode dar aulas. Hora de Luanda."
          actions={
            slots.length + exams.length > 0 ? (
              <PrintButton className="btn btn-quiet">
                <Printer className="size-4" /> Imprimir
              </PrintButton>
            ) : undefined
          }
        />

        {feito && (
          <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
            {feito}
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
          <section aria-label="Aulas da semana" className="space-y-3">
            {slots.length === 0 && (
              <Card>
                <EmptyState title="Sem aulas no horário deste semestre" />
              </Card>
            )}
            {slots.length > 0 &&
              days.map((d) => {
                const list = slots.filter((x) => x.weekday === d);
                const away = periods.filter((p) => p.weekday === d && !p.onDate);
                return (
                  <Card key={d} className={d === today ? "ring-1 ring-rio/30" : ""}>
                    <div className="flex items-center justify-between px-5 pt-4 pb-2">
                      <h2 className="text-[15px] font-semibold">{WEEKDAYS[d]}</h2>
                      {d === today && <Pill t="rio">Hoje</Pill>}
                    </div>
                    {list.length === 0 && away.length === 0 ? (
                      <p className="px-5 pb-4 text-[14px] text-ink-3">Sem aulas.</p>
                    ) : (
                      <ul className="px-2 pb-2">
                        {list.map((x) => (
                          <li key={x.id} className="flex gap-4 rounded-xl px-3 py-2.5">
                            <div className="w-14 shrink-0 font-mono text-[13px] leading-tight text-ink-2 tabular">
                              {x.startsAt}
                              <span className="block text-ink-3">{x.endsAt}</span>
                            </div>
                            <div className="min-w-0 flex-1 border-l-2 border-rio/25 pl-3">
                              <p className="font-medium text-ink">{x.discipline}</p>
                              <p className="text-[13px] text-ink-3">
                                Turma {x.classCode} · {LESSON_KIND_LABEL[x.kind]}
                                {x.room && ` · ${x.room}`}
                              </p>
                              <NextGap gap={nextLessonGap(x, calendar.today, calendar.cancelled, calendar.breaks, facultyOf.get(x.id))} />
                            </div>
                          </li>
                        ))}
                        {away.map((p) => (
                          <li key={p.id} className="flex gap-4 rounded-xl px-3 py-2.5">
                            <div className="w-14 shrink-0 font-mono text-[13px] leading-tight text-ink-3 tabular">
                              {p.startsAt}
                              <span className="block">{p.endsAt}</span>
                            </div>
                            <p className="min-w-0 flex-1 border-l-2 border-dashed border-line pl-3 text-[13px] text-ink-3">
                              Indisponível{p.note && ` · ${p.note}`}
                              {p.semester && ` · só no ${p.semester}`}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                );
              })}
          </section>

          <div className="space-y-4">
            <Card>
              <CardHeader title="Provas e vigilâncias" subtitle="Frequências e exames das suas disciplinas e os que a Secretaria lhe pediu para vigiar." />
              {exams.length === 0 ? (
                <EmptyState title="Sem provas marcadas" />
              ) : (
                <ul className="space-y-1 px-3 pb-3">
                  {exams.map((e) => {
                    const p = dateParts(e.startsAt);
                    return (
                      <li key={e.id} className="flex gap-3 rounded-xl px-2 py-2">
                        <div className="grid w-12 shrink-0 place-items-center rounded-xl border border-line py-1.5 text-center">
                          <span className="text-[18px] leading-none font-semibold tabular">{p.day}</span>
                          <span className="mt-0.5 text-[11px] font-semibold text-ink-3 uppercase">{p.month}</span>
                        </div>
                        <div className="min-w-0">
                          <p className="font-medium">
                            {e.discipline} <span className="text-[13px] font-normal text-ink-3">· {e.classCode}</span>
                            {e.invigilating && (
                              <span className="ml-2 align-middle">
                                <Pill t="rio">Vigilância</Pill>
                              </span>
                            )}
                          </p>
                          <p className="text-[12px] text-ink-3">
                            {formatLongDate(e.startsAt)} · {formatTime(e.startsAt)} · {e.durationMinutes} min
                          </p>
                          <p className="text-[12px] text-ink-3">
                            {EXAM_KIND_LABEL[e.kind]} · {EPOCH_LABEL[e.epoch]}
                            {e.room && ` · ${e.room}`} · {e.enrolled} {e.enrolled === 1 ? "estudante" : "estudantes"}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Aulas canceladas"
                subtitle="Uma aula que não dá num dia: os estudantes são avisados com o motivo. Também para uma aula das últimas duas semanas que não houve."
              />
              {calendar.cancelled.length > 0 && <CancelledLessons items={calendar.cancelled} back="/docente/horario" today={calendar.today} />}
              {calendar.slots.length > 0 && (
                <div className="border-t border-line pt-4">
                  <CancelLessonForm slots={calendar.slots} back="/docente/horario" formKey={calendar.cancelled.length} today={calendar.today} />
                </div>
              )}
            </Card>

            {calendar.breaks.length > 0 && (
              <Card>
                <CardHeader title="Dias sem aulas" subtitle="Feriados e pausas dos próximos dois meses, marcados pela Secretaria." />
                <BreakList items={calendar.breaks} />
              </Card>
            )}

            <Card>
              <CardHeader
                title="Quando não pode dar aulas"
                subtitle="Todas as semanas (sempre ou só num semestre), ou só num dia. A Secretaria não lhe marca aulas semanais nas horas de todas as semanas, nem provas ou vigilâncias em nenhuma delas."
              />
              {periods.length > 0 && (
                <ul className="divide-y divide-line border-y border-line" aria-label="Períodos indisponíveis">
                  {periods.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 px-5 py-2.5 text-[14px]">
                      <span className="min-w-0 flex-1">
                        {p.onDate ? `${formatDate(p.onDate)} (${WEEKDAYS[p.weekday].toLowerCase()})` : WEEKDAYS[p.weekday]},{" "}
                        <span className="font-mono tabular">
                          {p.startsAt}–{p.endsAt}
                        </span>
                        {(p.note || p.semester) && (
                          <span className="block text-[12px] text-ink-3">{[p.note, p.semester && `Só no ${p.semester}`].filter(Boolean).join(" · ")}</span>
                        )}
                      </span>
                      <ActionForm
                        action={removeUnavailabilityAction.bind(null, p.id, "/docente/horario")}
                        submitLabel="Retirar"
                        pendingLabel="…"
                        variant="quiet"
                        confirm={`Voltar a estar disponível ${p.onDate ? `a ${formatDate(p.onDate)}` : WEEKDAYS[p.weekday].toLowerCase()} das ${p.startsAt} às ${p.endsAt}?`}
                        className="shrink-0 [&_.btn]:px-2 [&_.btn]:py-0.5 [&_.btn]:text-[12px]"
                      />
                    </li>
                  ))}
                </ul>
              )}
              {/* Keyed so the form empties once a period is added. */}
              <ActionForm
                key={periods.length}
                action={addMyUnavailabilityAction}
                submitLabel="Registar"
                pendingLabel="A verificar…"
                fieldLabels={PERIOD_LABELS}
                className="grid grid-cols-2 sm:grid-cols-3 gap-3 px-5 py-4"
                footerClassName="col-span-2 sm:col-span-3"
              >
                <PeriodFields semesters={semesters} dayClassName="col-span-2 sm:col-span-1" noteClassName="col-span-2 sm:col-span-3" semesterClassName="col-span-2 sm:col-span-3" />
              </ActionForm>
            </Card>
          </div>
        </div>
      </div>

      <PrintableTimetable
        institution={institution}
        title={`Horário de ${viewer.fullName}`}
        subtitle={semester ? `${semester.academicYear}, ${semester.label}` : ""}
        lessons={slots.map((x) => ({
          id: x.id,
          weekday: x.weekday,
          startsAt: x.startsAt,
          endsAt: x.endsAt,
          title: x.discipline,
          lines: [`Turma ${x.classCode} · ${LESSON_KIND_LABEL[x.kind]}`, x.room ?? ""].filter(Boolean),
        }))}
        exams={exams.map((e) => ({
          id: e.id,
          date: formatDate(e.startsAt),
          time: formatTime(e.startsAt),
          title: `${e.discipline} (${e.classCode})${e.invigilating ? " · vigilância" : ""}`,
          kind: `${EXAM_KIND_LABEL[e.kind]} · ${EPOCH_LABEL[e.epoch]}`,
          room: e.room,
        }))}
        examsTitle="Provas e vigilâncias"
      />
    </>
  );
}

/** "Sem aula a 08/12/2026: motivo", under a lesson whose next date has none. */
function NextGap({ gap }: { gap: ReturnType<typeof nextLessonGap> }) {
  if (!gap) return null;
  return (
    <p className="mt-1 text-[12px] font-medium text-warn">
      {gap.cancelled ? "Cancelada" : "Sem aula"} a {formatDate(gap.date)}: {gap.why}
    </p>
  );
}
