import { Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getStudentProfile, getTimetable, getUpcomingExams } from "@/lib/dal/student";
import { getStudentCalendar } from "@/lib/dal/calendar";
import { BreakList } from "@/components/lesson-calendar";
import { nextLessonGap } from "@/lib/calendar";
import { PrintButton } from "@/components/print-button";
import { PrintableTimetable } from "@/components/printable-timetable";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { EXAM_KIND_LABEL, LESSON_KIND_LABEL, weekdayOfDate } from "@/lib/timetable";
import { dateParts, EPOCH_LABEL, formatDate, formatLongDate, formatTime, weekdayInLuanda, WEEKDAYS } from "@/lib/locale";

export const metadata = { title: "Horário" };

const hhmm = (t: string) => t.slice(0, 5);

export default async function HorarioPage() {
  const viewer = await requireRole("student");
  const [profile, entries, exams] = await Promise.all([
    getStudentProfile(viewer),
    getTimetable(viewer),
    getUpcomingExams(viewer, 10),
  ]);
  const calendar = profile.period ? await getStudentCalendar(viewer, profile.studentId, profile.period.semesterId) : null;
  const todayIdx = weekdayInLuanda();
  const clashing = entries.some((e) => e.clashesWith.length > 0) || exams.some((e) => e.clashesWith.length > 0);
  const days = [1, 2, 3, 4, 5, 6].filter((d) => d <= 5 || entries.some((e) => e.weekday === d));

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          eyebrow={profile.period ? `${profile.period.academicYear} · ${profile.period.semester}` : "Horário"}
          title="Horário"
          description={`Turma ${profile.classCode ?? "—"} · hora de Luanda`}
          actions={
            entries.length + exams.length > 0 ? (
              <PrintButton className="btn btn-quiet">
                <Printer className="size-4" /> Imprimir
              </PrintButton>
            ) : undefined
          }
        />

        {clashing && (
          <p role="alert" className="mb-4 rounded-[14px] border border-warn/25 bg-warn-soft px-4 py-3 text-[14px] text-ink">
            <strong className="font-semibold">Tem aulas ou provas à mesma hora.</strong> Acontece com disciplinas feitas com outra turma. Fale com a
            Secretaria Académica para saber como faz a prova ou a aula.
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <div className="space-y-3">
            {days.map((d) => {
              const list = entries.filter((e) => e.weekday === d);
              const isToday = d === todayIdx;
              return (
                <Card key={d} className={isToday ? "ring-1 ring-rio/30" : ""}>
                  <div className="flex items-center justify-between px-5 pt-4 pb-2">
                    <h2 className="text-[15px] font-semibold">{WEEKDAYS[d]}</h2>
                    {isToday && <Pill t="rio">Hoje</Pill>}
                  </div>
                  {list.length === 0 ? (
                    <p className="px-5 pb-4 text-[14px] text-ink-3">Sem aulas.</p>
                  ) : (
                    <ul className="px-2 pb-2">
                      {list.map((e) => (
                        <li key={e.id} className="flex gap-4 rounded-xl px-3 py-2.5">
                          <div className="w-14 shrink-0 font-mono text-[13px] leading-tight text-ink-2 tabular">
                            {hhmm(e.startsAt)}
                            <span className="block text-ink-3">{hhmm(e.endsAt)}</span>
                          </div>
                          <div className="min-w-0 flex-1 border-l-2 border-rio/25 pl-3">
                            <p className="font-medium text-ink">{e.discipline}</p>
                            <p className="text-[13px] text-ink-3">
                              {[LESSON_KIND_LABEL[e.kind], e.room, e.lecturer, e.otherTurma && `turma ${e.otherTurma}`].filter(Boolean).join(" · ")}
                            </p>
                            {e.clashesWith.length > 0 && (
                              <p className="mt-1">
                                <Pill t="warn">Coincide com {e.clashesWith.join(" e ")}</Pill>
                              </p>
                            )}
                            {calendar && (
                              <NextGap gap={nextLessonGap(e, calendar.today, calendar.cancelled, calendar.breaks, calendar.facultyOf.get(e.offeringId))} />
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              );
            })}
          </div>

          <div className="space-y-4 self-start">
            {calendar && calendar.cancelled.length + calendar.breaks.length > 0 && (
              <Card>
                <CardHeader title="Sem aulas" subtitle="Aulas canceladas, feriados e pausas dos próximos dois meses" />
                {calendar.cancelled.length > 0 && (
                  <ul className="divide-y divide-line border-t border-line" aria-label="Aulas canceladas">
                    {calendar.cancelled.map((c) => (
                      <li key={c.id} className="px-5 py-3">
                        <p className="font-medium">{c.discipline}</p>
                        <p className="text-[13px] text-ink-3">
                          {WEEKDAYS[weekdayOfDate(c.onDate)]}, {formatDate(c.onDate)} · {hhmm(c.startsAt)}–{hhmm(c.endsAt)}
                        </p>
                        <p className="text-[13px] text-warn">Cancelada: {c.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {calendar.breaks.length > 0 && <BreakList items={calendar.breaks} />}
              </Card>
            )}
            <Card>
              <CardHeader title="Calendário de provas" subtitle="Frequências e exames marcados" />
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
                          <p className="font-medium">{e.discipline}</p>
                          <p className="text-[12px] text-ink-3">
                            {formatLongDate(e.startsAt)} · {formatTime(e.startsAt)} · {e.durationMinutes} min
                          </p>
                          <p className="text-[12px] text-ink-3">
                            {EXAM_KIND_LABEL[e.kind]} · {EPOCH_LABEL[e.epoch]}
                            {e.room && ` · ${e.room}`}
                          </p>
                          {e.clashesWith.length > 0 && (
                            <p className="mt-1">
                              <Pill t="warn">À mesma hora que {e.clashesWith.join(" e ")}</Pill>
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>

      <PrintableTimetable
        institution={profile.institution.name}
        title={`Horário de ${profile.user.fullName}`}
        subtitle={[profile.course, profile.classCode ? `turma ${profile.classCode}` : null, profile.period ? `${profile.period.academicYear}, ${profile.period.semester}` : null].filter(Boolean).join(" · ")}
        lessons={entries.map((e) => ({
          id: e.id,
          weekday: e.weekday,
          startsAt: hhmm(e.startsAt),
          endsAt: hhmm(e.endsAt),
          title: e.discipline,
          lines: [[LESSON_KIND_LABEL[e.kind], e.room].filter(Boolean).join(" · "), e.lecturer ?? ""].filter(Boolean),
        }))}
        exams={exams.map((e) => ({
          id: e.id,
          date: formatDate(e.startsAt),
          time: formatTime(e.startsAt),
          title: e.discipline,
          kind: `${EXAM_KIND_LABEL[e.kind]} · ${EPOCH_LABEL[e.epoch]}`,
          room: e.room,
        }))}
        examsTitle="Próximas provas"
      />
    </>
  );
}

/** "Cancelada a 08/12/2026: motivo", under a lesson whose next date has none. */
function NextGap({ gap }: { gap: ReturnType<typeof nextLessonGap> }) {
  if (!gap) return null;
  return (
    <p className="mt-1 text-[12px] font-medium text-warn">
      {gap.cancelled ? "Cancelada" : "Sem aula"} a {formatDate(gap.date)}: {gap.why}
    </p>
  );
}
