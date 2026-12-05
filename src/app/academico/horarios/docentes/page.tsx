import { requirePermission } from "@/lib/auth";
import { listLecturerAvailability, liveSemesters } from "@/lib/dal/timetable";
import { addUnavailabilityAction, removeUnavailabilityAction } from "@/app/actions/timetable";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, WEEKDAYS } from "@/lib/locale";
import { cancelledNote } from "@/lib/calendar";
import { PERIOD_LABELS, PeriodFields, TimetableTabs } from "../fields";

export const metadata = { title: "Disponibilidade dos docentes · Horários e provas" };

const DONE: Record<string, string> = {
  "indisponibilidade-marcada": "Período registado. Não se podem marcar aulas desse docente nesse período.",
  "indisponibilidade-removida": "Período retirado. O docente volta a poder ter aulas nesse período.",
};

const BACK = "/academico/horarios/docentes";

export default async function LecturerAvailabilityPage({ searchParams }: PageProps<"/academico/horarios/docentes">) {
  const viewer = await requirePermission("horarios.gerir");
  const params = await searchParams;
  const [lecturers, semesters] = await Promise.all([listLecturerAvailability(viewer), liveSemesters(viewer)]);
  const canceladas = typeof params.canceladas === "string" ? Number.parseInt(params.canceladas, 10) : NaN;
  const feito =
    typeof params.feito === "string" && DONE[params.feito] ? `${DONE[params.feito]}${Number.isNaN(canceladas) ? "" : ` ${cancelledNote(canceladas)}`}` : undefined;
  const periods = lecturers.reduce((n, l) => n + l.periods.length, 0);

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Horários e provas"
        description="Quando cada docente não pode dar aulas: todas as semanas (em todos os semestres ou só num) ou só num dia. Nas horas semanais não se aceitam aulas desse docente; em qualquer delas não se aceitam provas nem vigilâncias. Os docentes também as indicam no seu horário."
      />
      <TimetableTabs current="docentes" />

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="self-start">
          {lecturers.length === 0 ? (
            <EmptyState title="Nenhum docente no seu âmbito" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-academic min-w-[560px]">
                <thead>
                  <tr>
                    <th>Docente</th>
                    <th className="text-right">Aulas por semana</th>
                    <th>Não pode dar aulas</th>
                  </tr>
                </thead>
                <tbody>
                  {lecturers.map((l) => (
                    <tr key={l.id}>
                      <td className="align-top">
                        <span className="font-medium">{l.name}</span>
                        <span className="block text-[12px] text-ink-3">{[l.title, l.department].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td className="text-right align-top tabular">{l.lessons}</td>
                      <td className="align-top">
                        {l.periods.length === 0 ? (
                          <span className="text-[13px] text-ink-3">Sempre disponível</span>
                        ) : (
                          <ul className="grid gap-1">
                            {l.periods.map((p) => (
                              <li key={p.id} className="flex items-start gap-2 text-[13px]">
                                <span className="min-w-0 flex-1">
                                  {p.onDate ? `${formatDate(p.onDate)} (${WEEKDAYS[p.weekday].toLowerCase()})` : WEEKDAYS[p.weekday]},{" "}
                                  <span className="font-mono tabular">
                                    {p.startsAt}–{p.endsAt}
                                  </span>
                                  {p.note && <span className="text-ink-3"> · {p.note}</span>}
                                  {p.semester && <span className="block text-[12px] text-ink-3">Só no {p.semester}</span>}
                                </span>
                                <ActionForm
                                  action={removeUnavailabilityAction.bind(null, p.id, BACK)}
                                  submitLabel="Retirar"
                                  pendingLabel="…"
                                  variant="quiet"
                                  confirm={`${l.name} passa a poder ter aulas ${p.onDate ? `a ${formatDate(p.onDate)}` : WEEKDAYS[p.weekday].toLowerCase()} das ${p.startsAt} às ${p.endsAt}?`}
                                  className="shrink-0 [&_.btn]:px-2 [&_.btn]:py-0.5 [&_.btn]:text-[12px]"
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {lecturers.length > 0 && (
          <Card className="self-start">
            <CardHeader title="Indicar indisponibilidade" subtitle="Todas as semanas (sempre, ou só num semestre), ou só num dia." />
            {/* Keyed so the form empties once a period is added. */}
            <ActionForm
              key={periods}
              action={addUnavailabilityAction}
              submitLabel="Registar"
              pendingLabel="A verificar…"
              fieldLabels={PERIOD_LABELS}
              className="grid grid-cols-2 sm:grid-cols-3 gap-4 px-5 pb-5"
              footerClassName="col-span-2 sm:col-span-3"
            >
              <FormField label="Docente" className="col-span-2 sm:col-span-3">
                <select name="lecturerId" required defaultValue="" className="field">
                  <option value="" disabled>
                    Escolha…
                  </option>
                  {lecturers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </FormField>
              <PeriodFields semesters={semesters} dayClassName="col-span-2 sm:col-span-1" noteClassName="col-span-2 sm:col-span-3" semesterClassName="col-span-2 sm:col-span-3" />
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
