import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getGroupTimetable, listSemesters, listTimetableGroups } from "@/lib/dal/timetable";
import { deleteExamAction, deleteSlotAction, saveExamAction, saveSlotAction } from "@/app/actions/timetable";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { EPOCH_LABEL, formatDate, ordinalYear, WEEKDAYS } from "@/lib/locale";
import { addMinutes, EXAM_KIND_LABEL, LESSON_KIND_LABEL, TEACHING_DAYS } from "@/lib/timetable";
import { EXAM_LABELS, ExamFields, OfferingSelect, SLOT_LABELS, SlotFields } from "./fields";

export const metadata = { title: "Horários e provas · Área Académica" };

const DONE: Record<string, string> = {
  "aula-marcada": "Aula acrescentada ao horário.",
  "aula-alterada": "Aula alterada. As aulas já registadas mantêm a data e a hora em que foram dadas.",
  "aula-removida": "Aula retirada do horário.",
  "prova-marcada": "Prova marcada. Os estudantes e o docente foram avisados.",
  "prova-alterada": "Prova alterada. Os estudantes e o docente foram avisados da nova data.",
  "prova-desmarcada": "Prova desmarcada.",
};

const SHIFT = { manha: "Manhã", tarde: "Tarde", noite: "Noite" } as const;

export default async function TimetablePage({ searchParams }: PageProps<"/academico/horarios">) {
  const viewer = await requirePermission("horarios.gerir");
  const params = await searchParams;
  const semesters = await listSemesters(viewer);
  const semester = semesters.find((x) => x.id === params.semestre) ?? semesters.find((x) => x.isCurrent) ?? semesters[0];
  const groups = semester ? await listTimetableGroups(viewer, semester.id) : [];
  const groupId = typeof params.turma === "string" ? params.turma : "";
  const data = semester && groupId ? await getGroupTimetable(viewer, groupId, semester.id) : null;
  const back = `/academico/horarios?semestre=${semester?.id ?? ""}${data ? `&turma=${data.group.id}` : ""}`;
  const feito = typeof params.feito === "string" ? DONE[params.feito] : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Horários e provas"
        description="As aulas semanais de cada turma e as datas das frequências e dos exames. Não se aceitam sobreposições na mesma turma, sala ou docente. Os estudantes vêem as alterações no portal e são avisados das provas."
      />

      <Card className="mb-4">
        {/* Keyed so the selects show the turma and semester just opened, not what was there before. */}
        <form key={`${semester?.id}:${data?.group.id ?? ""}`} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_1fr_auto]" aria-label="Escolher turma">
          <label>
            <span className="mb-1 block text-[12px] font-semibold text-ink-2">Semestre</span>
            <select name="semestre" defaultValue={semester?.id} className="field">
              {semesters.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.academicYear} · {x.label}
                  {x.isCurrent ? " (em curso)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[12px] font-semibold text-ink-2">Turma</span>
            <select name="turma" defaultValue={data?.group.id ?? ""} className="field">
              <option value="">Todas (resumo)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} · {g.course}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button className="btn btn-primary">Ver</button>
          </div>
        </form>
      </Card>

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}

      {!data ? (
        <Card>
          {groups.length === 0 ? (
            <EmptyState title="Nenhuma turma com disciplinas abertas neste semestre" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-academic min-w-[640px]">
                <thead>
                  <tr>
                    <th>Turma</th>
                    <th>Curso</th>
                    <th className="text-right">Disciplinas</th>
                    <th className="text-right">Aulas por semana</th>
                    <th className="text-right">Provas</th>
                    <th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.id}>
                      <td>
                        <Link href={`/academico/horarios?semestre=${semester!.id}&turma=${g.id}`} className="font-mono font-medium text-ink hover:text-rio">
                          {g.code}
                        </Link>
                      </td>
                      <td className="text-[14px]">
                        {g.course}
                        <span className="block text-[12px] text-ink-3">
                          {ordinalYear(g.yearOfStudy)} · {SHIFT[g.shift]}
                        </span>
                      </td>
                      <td className="text-right tabular">{g.disciplines}</td>
                      <td className="text-right tabular">{g.slots}</td>
                      <td className="text-right tabular">{g.exams}</td>
                      <td>
                        {g.withoutSlots > 0 ? (
                          <Pill t="warn">
                            {g.withoutSlots} {g.withoutSlots === 1 ? "disciplina" : "disciplinas"} sem horário
                          </Pill>
                        ) : (
                          <Pill t="pass">Horário completo</Pill>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <GroupTimetable data={data} back={back} semesterId={semester!.id} />
      )}
    </>
  );
}

type Data = NonNullable<Awaited<ReturnType<typeof getGroupTimetable>>>;

function GroupTimetable({ data, back, semesterId }: { data: Data; back: string; semesterId: string }) {
  const { group, offerings, slots, exams } = data;
  const days = TEACHING_DAYS.filter((d) => d <= 5 || slots.some((x) => x.weekday === d));
  const unscheduled = offerings.filter((o) => !slots.some((x) => x.offeringId === o.id));

  return (
    <>
      <Link href={`/academico/horarios?semestre=${semesterId}`} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Todas as turmas
      </Link>
      <h2 className="mb-1 text-[20px] font-semibold">
        Turma <span className="font-mono">{group.code}</span>
      </h2>
      <p className="mb-4 text-[14px] text-ink-2">
        {group.course} · {ordinalYear(group.yearOfStudy)} · {SHIFT[group.shift]} · {offerings.length}{" "}
        {offerings.length === 1 ? "disciplina" : "disciplinas"}
      </p>

      {offerings.length === 0 ? (
        <Card>
          <EmptyState title="Esta turma não tem disciplinas abertas neste semestre" />
        </Card>
      ) : (
        <>
          {unscheduled.length > 0 && (
            <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
              Sem aulas no horário: {unscheduled.map((o) => o.discipline).join(", ")}.
            </p>
          )}

          <section aria-label="Horário semanal" className={`mb-6 grid gap-3 md:grid-cols-3 ${days.length === 6 ? "xl:grid-cols-6" : "xl:grid-cols-5"}`}>
            {days.map((d) => {
              const list = slots.filter((x) => x.weekday === d);
              return (
                <Card key={d} className="self-start">
                  <h3 className="px-4 pt-3 pb-2 text-[14px] font-semibold">{WEEKDAYS[d]}</h3>
                  {list.length === 0 ? (
                    <p className="px-4 pb-3 text-[13px] text-ink-3">Sem aulas.</p>
                  ) : (
                    <ul className="grid gap-1.5 px-2 pb-2">
                      {list.map((x) => (
                        <li key={x.id}>
                          <details className="group rounded-xl border border-line open:border-rio/40 open:bg-canvas">
                            <summary className="cursor-pointer list-none px-3 py-2 [&::-webkit-details-marker]:hidden">
                              <span className="block font-mono text-[12px] text-ink-2 tabular">
                                {x.startsAt}–{x.endsAt}
                              </span>
                              <span className="block text-[14px] leading-snug font-medium">{x.discipline}</span>
                              <span className="block text-[12px] text-ink-3">
                                {LESSON_KIND_LABEL[x.kind]}
                                {x.room && ` · ${x.room}`}
                              </span>
                            </summary>
                            <div className="border-t border-line px-3 py-3">
                              <ActionForm
                                action={saveSlotAction.bind(null, x.id, back)}
                                submitLabel="Guardar"
                                pendingLabel="A guardar…"
                                fieldLabels={SLOT_LABELS}
                                className="grid grid-cols-2 gap-3"
                                footerClassName="col-span-2"
                              >
                                <input type="hidden" name="offeringId" value={x.offeringId} />
                                <SlotFields value={x} />
                              </ActionForm>
                              {x.lessons === 0 ? (
                                <ActionForm
                                  action={deleteSlotAction.bind(null, x.id, back)}
                                  submitLabel="Retirar do horário"
                                  pendingLabel="A retirar…"
                                  variant="danger"
                                  confirm={`Retirar a aula de ${x.discipline} de ${WEEKDAYS[x.weekday].toLowerCase()}, ${x.startsAt}?`}
                                  className="mt-3 border-t border-line pt-3"
                                />
                              ) : (
                                <p className="mt-3 border-t border-line pt-3 text-[12px] text-ink-3">
                                  {x.lessons} {x.lessons === 1 ? "aula registada" : "aulas registadas"} neste horário: pode mudá-lo, não apagá-lo.
                                </p>
                              )}
                            </div>
                          </details>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              );
            })}
          </section>

          <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
            <Card className="self-start">
              <CardHeader title="Acrescentar aula" subtitle="Uma aula por semana, sempre no mesmo dia e hora." />
              <ActionForm
                action={saveSlotAction.bind(null, null, back)}
                submitLabel="Acrescentar ao horário"
                pendingLabel="A verificar…"
                fieldLabels={SLOT_LABELS}
                className="grid grid-cols-2 gap-4 px-5 pb-5"
                footerClassName="col-span-2"
              >
                <OfferingSelect offerings={offerings} value={unscheduled[0]?.id} />
                <SlotFields />
              </ActionForm>
            </Card>

            <Card className="self-start">
              <CardHeader title="Provas" subtitle="Frequências e exames desta turma. Os estudantes inscritos e o docente são avisados de cada marcação ou mudança." />
              {exams.length === 0 ? (
                <p className="px-5 pb-4 text-[14px] text-ink-3">Nenhuma prova marcada.</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {exams.map((e) => (
                    <li key={e.id}>
                      <details className="px-5 py-3">
                        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 [&::-webkit-details-marker]:hidden">
                          <span className="w-24 font-mono text-[13px] tabular">{formatDate(e.date)}</span>
                          <span className="font-mono text-[13px] text-ink-2 tabular">
                            {e.time}–{addMinutes(e.time, e.durationMinutes)}
                          </span>
                          <span className="min-w-0 flex-1 font-medium">{e.discipline}</span>
                          <span className="text-[12px] text-ink-3">
                            {EXAM_KIND_LABEL[e.kind]} · {EPOCH_LABEL[e.epoch]}
                            {e.room && ` · ${e.room}`}
                          </span>
                        </summary>
                        <div className="mt-3 rounded-xl bg-canvas px-4 py-3">
                          <ActionForm
                            action={saveExamAction.bind(null, e.id, back)}
                            submitLabel="Guardar"
                            pendingLabel="A guardar…"
                            fieldLabels={EXAM_LABELS}
                            className="grid grid-cols-2 gap-3 sm:grid-cols-3"
                            footerClassName="col-span-2 sm:col-span-3"
                          >
                            <input type="hidden" name="offeringId" value={e.offeringId} />
                            <ExamFields value={e} />
                          </ActionForm>
                          <ActionForm
                            action={deleteExamAction.bind(null, e.id, back)}
                            submitLabel="Desmarcar"
                            pendingLabel="A desmarcar…"
                            variant="danger"
                            confirm={`Desmarcar ${EXAM_KIND_LABEL[e.kind].toLowerCase()} de ${e.discipline} de ${formatDate(e.date)}?`}
                            className="mt-3 border-t border-line pt-3"
                          />
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
              <div className="px-5 py-5">
                <h3 className="mb-3 text-[14px] font-semibold">Marcar prova</h3>
                <ActionForm
                  action={saveExamAction.bind(null, null, back)}
                  submitLabel="Marcar e avisar"
                  pendingLabel="A verificar…"
                  fieldLabels={EXAM_LABELS}
                  className="grid grid-cols-2 gap-3 sm:grid-cols-3"
                  footerClassName="col-span-2 sm:col-span-3"
                >
                  <OfferingSelect offerings={offerings} />
                  <ExamFields />
                </ActionForm>
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
