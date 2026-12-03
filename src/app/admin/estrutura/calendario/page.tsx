import { requirePermission } from "@/lib/auth";
import { getCalendar } from "@/lib/dal/structure";
import { createYearAction, saveSemesterAction, setCurrentSemesterAction } from "@/app/actions/structure";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { formatDate } from "@/lib/locale";
import { Disclosure, StructureTabs, STRUCTURE_LABELS } from "../parts";

export const metadata = { title: "Calendário académico · Administração" };

type Semester = { id: string; number: number; label: string; startsOn: string; endsOn: string; isCurrent: boolean };

export default async function CalendarPage() {
  const viewer = await requirePermission("admin.estrutura");
  const years = await getCalendar(viewer);

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Calendário académico"
        description="Anos lectivos e semestres. O semestre actual é o que os estudantes vêem como «em curso»; o ano do semestre actual é o ano em que a secretaria matricula."
      />
      <StructureTabs active="calendario" />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {years.length === 0 && (
            <Card>
              <EmptyState title="Ainda sem anos lectivos">Crie o primeiro ano lectivo ao lado.</EmptyState>
            </Card>
          )}
          {years.map((y) => {
            const missing = [1, 2].filter((n) => !y.semesters.some((s) => s.number === n));
            return (
              <Card key={y.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-5">
                  <h2 className="font-display text-[22px] leading-tight">
                    {y.label} {y.isCurrent && <Pill t="pass">Ano actual</Pill>}
                  </h2>
                  <p className="text-[13px] text-ink-3 tabular">
                    {formatDate(y.startsOn)} a {formatDate(y.endsOn)}
                  </p>
                </div>
                <ul className="mt-4 divide-y divide-line border-t border-line">
                  {y.semesters.map((s) => (
                    <li key={s.id} className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-[15px] font-semibold">
                            {s.label} {s.isCurrent && <Pill t="rio">Em curso</Pill>}
                          </p>
                          <p className="mt-0.5 text-[13px] text-ink-3 tabular">
                            {formatDate(s.startsOn)} a {formatDate(s.endsOn)}
                          </p>
                        </div>
                        {!s.isCurrent && (
                          <ActionForm
                            action={setCurrentSemesterAction.bind(null, s.id)}
                            submitLabel="Tornar actual"
                            pendingLabel="A alterar…"
                            variant="quiet"
                            confirm={`Tornar o ${s.label} de ${y.label} o período actual? Os portais passam a mostrar este semestre.`}
                          />
                        )}
                      </div>
                      <Disclosure summary="Alterar datas" className="mt-2">
                        <SemesterForm yearId={y.id} semester={s} />
                      </Disclosure>
                    </li>
                  ))}
                  {missing.length > 0 && (
                    <li className="px-5 py-4">
                      <Disclosure summary={`Acrescentar o ${missing[0]}.º semestre`}>
                        <SemesterForm yearId={y.id} number={missing[0]} defaults={{ startsOn: y.startsOn, endsOn: y.endsOn }} />
                      </Disclosure>
                    </li>
                  )}
                </ul>
              </Card>
            );
          })}
        </div>

        <Card className="h-fit p-5">
          <h2 className="text-[15px] font-semibold">Novo ano lectivo</h2>
          <p className="mt-1 text-[13px] text-ink-3">O nome (ex.: 2027/2028) segue as datas. Depois acrescente os semestres.</p>
          <ActionForm action={createYearAction} submitLabel="Criar ano lectivo" resetOnSuccess fieldLabels={STRUCTURE_LABELS} footerClassName="mt-4" className="mt-4">
            <div className="grid gap-3">
              <FormField label="Início">
                <input type="date" name="startsOn" className="field" />
              </FormField>
              <FormField label="Fim">
                <input type="date" name="endsOn" className="field" />
              </FormField>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

function SemesterForm({
  yearId,
  semester,
  number,
  defaults,
}: {
  yearId: string;
  semester?: Semester;
  number?: number;
  defaults?: { startsOn: string; endsOn: string };
}) {
  return (
    <ActionForm
      action={saveSemesterAction}
      submitLabel={semester ? "Guardar datas" : "Acrescentar semestre"}
      variant={semester ? "quiet" : "primary"}
      fieldLabels={STRUCTURE_LABELS}
      footerClassName="mt-3"
    >
      <input type="hidden" name="academicYearId" value={yearId} />
      {semester && <input type="hidden" name="id" value={semester.id} />}
      <input type="hidden" name="number" value={semester?.number ?? number} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Início">
          <input type="date" name="startsOn" className="field" defaultValue={semester?.startsOn ?? defaults?.startsOn} />
        </FormField>
        <FormField label="Fim">
          <input type="date" name="endsOn" className="field" defaultValue={semester?.endsOn ?? defaults?.endsOn} />
        </FormField>
      </div>
    </ActionForm>
  );
}
