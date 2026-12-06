import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getGroupTimetable, listInvigilatorChoices, listMyInvigilations, listRooms, listSemesters, listTimetableGroups } from "@/lib/dal/timetable";
import { deleteExamAction, deleteSlotAction, saveExamAction, saveSlotAction } from "@/app/actions/timetable";
import { ActionForm } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { PrintableTimetable } from "@/components/printable-timetable";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { EPOCH_LABEL, formatDate, formatTime, ordinalYear, WEEKDAYS } from "@/lib/locale";
import { addMinutes, EXAM_KIND_LABEL, LESSON_KIND_LABEL, overfull, TEACHING_DAYS } from "@/lib/timetable";
import { EXAM_LABELS, ExamFields, OfferingSelect, SLOT_LABELS, SlotFields, TimetableTabs, type PersonChoice, type RoomChoice } from "./fields";

export const metadata = { title: "Horários e provas · Área Académica" };

const DONE: Record<string, string> = {
  "aula-marcada": "Aula acrescentada ao horário.",
  "aula-alterada": "Aula alterada. As aulas já registadas mantêm a data e a hora em que foram dadas.",
  "aula-removida": "Aula retirada do horário.",
  "prova-marcada": "Prova marcada. Os estudantes, o docente e os vigilantes foram avisados.",
  "prova-alterada": "Prova alterada. Quem foi afectado pela mudança foi avisado.",
  "prova-desmarcada": "Prova desmarcada.",
  "prova-marcada-faltam-vigilantes": "Prova marcada e avisada. Ainda tem menos vigilantes do que os precisos para os estudantes inscritos: acrescente-os quando souber quem vigia.",
  "prova-alterada-faltam-vigilantes": "Prova alterada. Ainda tem menos vigilantes do que os precisos para os estudantes inscritos.",
};

const students = (n: number) => `${n} ${n === 1 ? "estudante" : "estudantes"}`;

/** "Faltam 2 vigilantes": people still needed to watch over a test. */
const missing = (e: { needed: number; watching: number }) => {
  const n = e.needed - e.watching;
  return `Falta${n === 1 ? "" : "m"} ${n} ${n === 1 ? "vigilante" : "vigilantes"}`;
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
  const rooms = data ? await listRooms(viewer) : [];
  const invigilators = data ? await listInvigilatorChoices(viewer) : [];
  const watching = data ? [] : await listMyInvigilations(viewer);
  const back = `/academico/horarios?semestre=${semester?.id ?? ""}${data ? `&turma=${data.group.id}` : ""}`;
  const feito = typeof params.feito === "string" ? DONE[params.feito] : undefined;
  const choques = feito && typeof params.choques === "string" ? Number.parseInt(params.choques, 10) || 0 : 0;
  const taxas = feito && typeof params.taxas === "string" ? Number.parseInt(params.taxas, 10) || 0 : 0;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          eyebrow="Secretaria"
          title="Horários e provas"
          description="As aulas semanais de cada turma e as datas das frequências e dos exames. Não se aceitam sobreposições na mesma turma, sala ou docente, nem salas pequenas demais para a turma. Os estudantes vêem as alterações no portal e são avisados das provas."
        />
        <TimetableTabs current="turmas" />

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
            {taxas > 0 && (
              <>
                {" "}
                {taxas === 1 ? "Uma taxa de exame por pagar mudou de prazo" : `${taxas} taxas de exame por pagar mudaram de prazo`} com a prova, e os estudantes
                foram avisados.
              </>
            )}
          </p>
        )}
        {choques > 0 && (
          <p role="alert" className="rise mb-4 rounded-[14px] border border-warn/25 bg-warn-soft px-4 py-3 text-[14px] text-ink">
            <strong className="font-semibold">{students(choques)} {choques === 1 ? "tem" : "têm"} outra prova a essa hora</strong>, de uma disciplina que
            {choques === 1 ? " faz" : " fazem"} com outra turma. A prova ficou marcada: veja quem na lista de provas e mude a data, se puder.
          </p>
        )}

        {!data && watching.length > 0 && (
          <Card className="mb-4">
            <CardHeader title="As suas vigilâncias" subtitle="Provas a que a Secretaria o pôs a vigiar." />
            <ul className="divide-y divide-line border-t border-line" aria-label="As suas vigilâncias">
              {watching.map((w) => (
                <li key={w.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 py-2.5 text-[14px]">
                  <span className="w-24 font-mono text-[13px] tabular">{formatDate(w.date)}</span>
                  <span className="font-mono text-[13px] text-ink-2 tabular">
                    {w.time}–{addMinutes(w.time, w.durationMinutes)}
                  </span>
                  <Link href={`/academico/horarios?semestre=${w.semesterId}&turma=${w.classGroupId}`} className="min-w-0 flex-1 font-medium hover:text-rio">
                    {w.discipline} <span className="font-normal text-ink-3">· {w.classCode}</span>
                  </Link>
                  <span className="text-[12px] text-ink-3">
                    {EXAM_KIND_LABEL[w.kind]}
                    {w.room && ` · ${w.room}`} · {w.enrolled} {w.enrolled === 1 ? "estudante" : "estudantes"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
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
                          <span className="flex flex-wrap gap-1.5">
                            {g.withoutSlots > 0 ? (
                              <Pill t="warn">
                                {g.withoutSlots} {g.withoutSlots === 1 ? "disciplina" : "disciplinas"} sem horário
                              </Pill>
                            ) : (
                              <Pill t="pass">Horário completo</Pill>
                            )}
                            {g.overfull > 0 && (
                              <Pill t="fail">
                                {g.overfull} em {g.overfull === 1 ? "sala pequena" : "salas pequenas"}
                              </Pill>
                            )}
                            {g.understaffed > 0 && (
                              <Pill t="warn">
                                {g.understaffed} {g.understaffed === 1 ? "prova sem vigilantes bastantes" : "provas sem vigilantes bastantes"}
                              </Pill>
                            )}
                            {g.clashing > 0 && (
                              <Pill t="warn">
                                {g.clashing} {g.clashing === 1 ? "prova coincide" : "provas coincidem"} com outra de estudantes
                              </Pill>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        ) : (
          <GroupTimetable data={data} back={back} semesterId={semester!.id} rooms={rooms} invigilators={invigilators} />
        )}
      </div>
      {data && (
        <PrintableTimetable
          institution={data.institution}
          title={`Horário da turma ${data.group.code}`}
          subtitle={`${data.group.course} · ${ordinalYear(data.group.yearOfStudy)} · ${SHIFT[data.group.shift]} · ${data.semester.academicYear}, ${data.semester.label}`}
          lessons={data.slots.map((x) => ({
            id: x.id,
            weekday: x.weekday,
            startsAt: x.startsAt,
            endsAt: x.endsAt,
            title: x.discipline,
            lines: [[LESSON_KIND_LABEL[x.kind], x.room].filter(Boolean).join(" · "), x.lecturer ?? ""].filter(Boolean),
          }))}
          exams={data.exams.map((e) => ({
            id: e.id,
            date: formatDate(e.date),
            time: `${e.time}–${addMinutes(e.time, e.durationMinutes)}`,
            title: e.discipline,
            kind: `${EXAM_KIND_LABEL[e.kind]} · ${EPOCH_LABEL[e.epoch]}`,
            room: e.room,
          }))}
        />
      )}
    </>
  );
}

type Data = NonNullable<Awaited<ReturnType<typeof getGroupTimetable>>>;

function GroupTimetable({
  data,
  back,
  semesterId,
  rooms,
  invigilators,
}: {
  data: Data;
  back: string;
  semesterId: string;
  rooms: RoomChoice[];
  invigilators: PersonChoice[];
}) {
  const { group, offerings, slots, exams } = data;
  // Bookings enrolment has outgrown since the room was chosen.
  const cramped = [...slots.filter((x) => overfull(x.roomCapacity, x.enrolled)), ...exams.filter((e) => overfull(e.roomCapacity, e.enrolled))];
  const days = TEACHING_DAYS.filter((d) => d <= 5 || slots.some((x) => x.weekday === d));
  const unscheduled = offerings.filter((o) => !slots.some((x) => x.offeringId === o.id));

  return (
    <>
      <Link href={`/academico/horarios?semestre=${semesterId}`} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Todas as turmas
      </Link>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="mb-1 text-[20px] font-semibold">
            Turma <span className="font-mono">{group.code}</span>
          </h2>
          <p className="text-[14px] text-ink-2">
            {group.course} · {ordinalYear(group.yearOfStudy)} · {SHIFT[group.shift]} · {offerings.length}{" "}
            {offerings.length === 1 ? "disciplina" : "disciplinas"}
          </p>
        </div>
        {slots.length + exams.length > 0 && (
          <PrintButton>
            <Printer className="size-4" /> Imprimir horário
          </PrintButton>
        )}
      </div>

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
          {cramped.length > 0 && (
            <p role="alert" className="mb-4 rounded-[14px] border border-fail/20 bg-fail-soft px-4 py-3 text-[14px] text-ink">
              <strong className="font-semibold text-fail">Salas pequenas demais.</strong> Entraram mais estudantes depois de as salas serem escolhidas:{" "}
              {cramped.map((x) => `${x.discipline} (${x.enrolled} inscritos, ${x.room} com ${x.roomCapacity} lugares)`).join("; ")}. Escolha outra sala
              para {cramped.length === 1 ? "essa aula ou prova" : "essas aulas ou provas"}.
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
                              {overfull(x.roomCapacity, x.enrolled) && (
                                <span className="mt-1 block">
                                  <Pill t="fail">
                                    {x.enrolled} inscritos, {x.roomCapacity} lugares
                                  </Pill>
                                </span>
                              )}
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
                                <SlotFields rooms={rooms} value={x} />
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
                <SlotFields rooms={rooms} />
              </ActionForm>
            </Card>

            <Card className="self-start">
              <CardHeader title="Provas" subtitle="Frequências e exames desta turma. Os estudantes inscritos, o docente e os vigilantes são avisados de cada marcação ou mudança." />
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
                          {(e.invigilators.length > 0 || overfull(e.roomCapacity, e.enrolled) || (!e.past && e.needed > e.watching) || e.clashes.length > 0) && (
                            <span className="flex w-full flex-wrap items-center gap-2 pl-0 text-[12px] text-ink-3 sm:pl-27">
                              {e.invigilators.length > 0 && <span>Vigilância: {e.invigilators.map((i) => i.name).join(", ")}</span>}
                              {!e.past && e.needed > e.watching && (
                                <Pill t="warn">
                                  {missing(e)} ({e.enrolled} estudantes)
                                </Pill>
                              )}
                              {overfull(e.roomCapacity, e.enrolled) && (
                                <Pill t="fail">
                                  {e.enrolled} inscritos, {e.roomCapacity} lugares
                                </Pill>
                              )}
                              {e.clashes.length > 0 && <Pill t="warn">{students(new Set(e.clashes.map((c) => c.studentId)).size)} com outra prova</Pill>}
                            </span>
                          )}
                        </summary>
                        {e.clashes.length > 0 && (
                          <div className="mt-3 rounded-xl border border-warn/25 bg-warn-soft px-4 py-3 text-[13px]">
                            <p className="font-semibold">Estudantes com outra prova a essa hora</p>
                            <ul className="mt-1 space-y-0.5" aria-label="Estudantes com outra prova">
                              {e.clashes.map((c) => (
                                <li key={`${c.studentId}:${c.other.id}`}>
                                  <Link href={`/academico/estudantes/${c.studentId}`} className="font-medium hover:text-rio">
                                    {c.student}
                                  </Link>{" "}
                                  <span className="font-mono text-[12px] text-ink-3">{c.studentNumber}</span>: {EXAM_KIND_LABEL[c.other.kind].toLowerCase()} de {c.other.discipline}{" "}
                                  (turma {c.other.classCode}),{" "}
                                  <span className="whitespace-nowrap">
                                    {formatTime(c.other.startsAt)}–{addMinutes(formatTime(c.other.startsAt), c.other.durationMinutes)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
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
                            <ExamFields rooms={rooms} invigilators={invigilators} value={e} />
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
                  <ExamFields rooms={rooms} invigilators={invigilators} />
                </ActionForm>
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
