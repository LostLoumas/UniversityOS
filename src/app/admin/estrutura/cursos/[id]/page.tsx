import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { getCurriculum } from "@/lib/dal/structure";
import { saveDisciplineAction, setPrecedencesAction } from "@/app/actions/structure";
import { comesBefore, MAX_PRECEDENCES, requiredList } from "@/lib/precedences";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, PageHeader, TextLink } from "@/components/ui";
import { Disclosure, RemoveButton, STRUCTURE_LABELS } from "../../parts";

export const metadata = { title: "Plano curricular · Administração" };

type Discipline = {
  id: string;
  code: string;
  name: string;
  yearOfStudy: number;
  semesterNumber: number;
  credits: number;
  workloadHours: number;
};

export default async function CurriculumPage({ params }: PageProps<"/admin/estrutura/cursos/[id]">) {
  const viewer = await requirePermission("admin.estrutura");
  const { id } = await params;
  const data = await getCurriculum(viewer, id);
  if (!data) notFound();
  const { course, disciplines, precedences } = data;
  const years = Array.from({ length: course.durationYears }, (_, i) => i + 1);
  const totalCredits = disciplines.reduce((s, d) => s + d.credits, 0);

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/admin/estrutura">← Estrutura académica</TextLink>}
        title={`Plano curricular · ${course.name}`}
        description={`${course.degree} · ${course.durationYears} anos · ${data.department}, ${data.faculty} · ${disciplines.length} disciplinas, ${totalCredits} créditos`}
      />

      <div className="space-y-6">
        {years.map((y) => (
          <Card key={y}>
            <h2 className="px-5 pt-5 font-display text-[20px]">{y}.º ano</h2>
            <div className="grid gap-px bg-line md:grid-cols-2 mt-4 border-t border-line">
              {[1, 2].map((sem) => {
                const list = disciplines.filter((d) => d.yearOfStudy === y && d.semesterNumber === sem);
                const credits = list.reduce((s, d) => s + d.credits, 0);
                return (
                  <section key={sem} className="bg-surface px-5 py-4">
                    <p className="eyebrow flex justify-between">
                      <span>{sem}.º semestre</span>
                      <span className="tabular">{credits} créditos</span>
                    </p>
                    {list.length === 0 ? (
                      <p className="mt-3 text-[13px] text-ink-3">Sem disciplinas.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-line">
                        {list.map((d) => (
                          <li key={d.id} className="py-2.5">
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="min-w-0">
                                <span className="mr-2 font-mono text-[12px] text-ink-3">{d.code}</span>
                                <span className="text-[14px]">{d.name}</span>
                              </span>
                              <span className="shrink-0 text-[12px] text-ink-3 tabular">
                                {d.credits} cr · {d.workloadHours} h
                              </span>
                            </div>
                            {precedences.has(d.id) && (
                              <p className="mt-0.5 text-[12px] text-ink-2">
                                <span className="text-ink-3">Precedências:</span> {requiredList(precedences.get(d.id)!)}
                              </p>
                            )}
                            <div className="mt-1 flex flex-wrap gap-x-4">
                              <Disclosure summary="Editar" className="open:basis-full">
                                <DisciplineForm courseId={course.id} years={years} discipline={d} />
                                <RemoveButton kind="disciplina" id={d.id} name={`a disciplina ${d.name}`} />
                              </Disclosure>
                              {disciplines.some((e) => comesBefore(e, d)) && (
                                <Disclosure summary="Precedências" className="open:basis-full">
                                  <PrecedencesForm
                                    discipline={d}
                                    earlier={disciplines.filter((e) => comesBefore(e, d))}
                                    chosen={new Set((precedences.get(d.id) ?? []).map((r) => r.id))}
                                  />
                                </Disclosure>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          </Card>
        ))}

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Acrescentar disciplina</h2>
          <p className="mt-1 text-[13px] text-ink-3">
            As turmas que já abriram disciplinas recebem as novas quando usar «Abrir disciplinas do plano» na turma.
          </p>
          <div className="mt-3">
            <DisciplineForm courseId={course.id} years={years} />
          </div>
        </Card>
      </div>
    </>
  );
}

function DisciplineForm({ courseId, years, discipline }: { courseId: string; years: number[]; discipline?: Discipline }) {
  return (
    <ActionForm
      action={saveDisciplineAction}
      submitLabel={discipline ? "Guardar" : "Acrescentar disciplina"}
      variant={discipline ? "quiet" : "primary"}
      resetOnSuccess={!discipline}
      fieldLabels={STRUCTURE_LABELS}
      footerClassName="mt-3"
    >
      <input type="hidden" name="courseId" value={courseId} />
      {discipline && <input type="hidden" name="id" value={discipline.id} />}
      <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
        <FormField label="Código">
          <input name="code" className="field font-mono uppercase" defaultValue={discipline?.code} />
        </FormField>
        <FormField label="Nome">
          <input name="name" className="field" defaultValue={discipline?.name} />
        </FormField>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <FormField label="Ano">
          <select name="yearOfStudy" className="field" defaultValue={discipline?.yearOfStudy ?? 1}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}.º ano
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Semestre">
          <select name="semesterNumber" className="field" defaultValue={discipline?.semesterNumber ?? 1}>
            <option value={1}>1.º</option>
            <option value={2}>2.º</option>
          </select>
        </FormField>
        <FormField label="Créditos">
          <input name="credits" className="field tabular" inputMode="numeric" defaultValue={discipline?.credits ?? 6} />
        </FormField>
        <FormField label="Horas">
          <input name="workloadHours" className="field tabular" inputMode="numeric" defaultValue={discipline?.workloadHours ?? 72} />
        </FormField>
      </div>
    </ActionForm>
  );
}

/** Which earlier disciplinas of the plan this one requires. */
function PrecedencesForm({ discipline, earlier, chosen }: { discipline: Discipline; earlier: Discipline[]; chosen: Set<string> }) {
  return (
    <ActionForm action={setPrecedencesAction.bind(null, discipline.id)} submitLabel="Guardar precedências" variant="quiet" footerClassName="mt-3">
      <fieldset>
        <legend className="text-[13px] text-ink-2">
          Para se inscrever em {discipline.name}, o estudante tem de ter feito (ou estar a fazer) as disciplinas marcadas. No máximo {MAX_PRECEDENCES}, de
          semestres anteriores.
        </legend>
        <div className="mt-2 grid max-h-64 gap-0.5 overflow-y-auto">
          {earlier.map((e) => (
            <label key={e.id} className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1 text-[13px] hover:bg-surface">
              <input type="checkbox" name="requer" value={e.id} defaultChecked={chosen.has(e.id)} className="size-4 accent-rio" />
              <span className="w-14 font-mono text-[12px] text-ink-3">{e.code}</span>
              <span className="min-w-0 flex-1">{e.name}</span>
              <span className="text-[11px] text-ink-3 tabular">
                {e.yearOfStudy}.º ano, {e.semesterNumber}.º sem.
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </ActionForm>
  );
}
