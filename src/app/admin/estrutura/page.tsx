import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { getOrganisation } from "@/lib/dal/structure";
import { saveCourseAction, saveDepartmentAction, saveFacultyAction } from "@/app/actions/structure";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { Disclosure, RemoveButton, StructureTabs, STRUCTURE_LABELS } from "./parts";

export const metadata = { title: "Estrutura académica · Administração" };

const DEGREES = ["Licenciatura", "Mestrado", "Doutoramento", "Bacharelato"];

export default async function OrganisationPage() {
  const viewer = await requirePermission("admin.estrutura");
  const faculties = await getOrganisation(viewer);
  const allDepartments = faculties.flatMap((f) => f.departments.map((d) => ({ ...d, faculty: f.name })));

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Estrutura académica"
        description="Faculdades, departamentos e cursos, com o plano curricular de cada curso. Só é possível remover o que ainda não está a ser usado."
      />
      <StructureTabs active="organizacao" />

      <div className="space-y-6">
        {faculties.length === 0 && (
          <Card>
            <EmptyState title="Ainda sem faculdades">Comece por criar a primeira faculdade.</EmptyState>
          </Card>
        )}
        {faculties.map((f) => (
          <Card key={f.id}>
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
              <div>
                <p className="eyebrow">{f.code}</p>
                <h2 className="mt-1 font-display text-[22px] leading-tight">{f.name}</h2>
              </div>
              <Disclosure summary="Editar faculdade">
                <ActionForm action={saveFacultyAction} submitLabel="Guardar" variant="quiet" fieldLabels={STRUCTURE_LABELS} footerClassName="mt-3">
                  <input type="hidden" name="id" value={f.id} />
                  <NameCode code={f.code} name={f.name} />
                </ActionForm>
                <RemoveButton kind="faculdade" id={f.id} name={`a faculdade ${f.name}`} />
              </Disclosure>
            </div>

            <div className="mt-4 divide-y divide-line border-t border-line">
              {f.departments.map((d) => (
                <section key={d.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h3 className="text-[15px] font-semibold">
                      {d.name} <span className="ml-1 font-mono text-[12px] font-normal text-ink-3">{d.code}</span>
                    </h3>
                    <Disclosure summary="Editar departamento">
                      <ActionForm action={saveDepartmentAction} submitLabel="Guardar" variant="quiet" fieldLabels={STRUCTURE_LABELS} footerClassName="mt-3">
                        <input type="hidden" name="id" value={d.id} />
                        <input type="hidden" name="facultyId" value={f.id} />
                        <NameCode code={d.code} name={d.name} />
                      </ActionForm>
                      <RemoveButton kind="departamento" id={d.id} name={`o departamento ${d.name}`} />
                    </Disclosure>
                  </div>

                  {d.courses.length > 0 && (
                    <ul className="mt-3 space-y-2">
                      {d.courses.map((c) => (
                        <li key={c.id} className="rounded-xl border border-line px-4 py-3">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                            <Link href={`/admin/estrutura/cursos/${c.id}`} className="min-w-0 flex-1 font-medium hover:text-rio">
                              {c.degree} em {c.name}
                              <span className="ml-2 font-mono text-[12px] font-normal text-ink-3">{c.code}</span>
                            </Link>
                            <span className="text-[12px] text-ink-3 tabular">
                              {c.durationYears} anos · {c.disciplines} disciplinas · {c.students} estudantes
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-4">
                            <Link href={`/admin/estrutura/cursos/${c.id}`} className="text-[13px] font-semibold text-rio">
                              Plano curricular →
                            </Link>
                            <Disclosure summary="Editar curso">
                              <CourseForm departments={allDepartments} course={c} />
                              <RemoveButton kind="curso" id={c.id} name={`o curso ${c.name}`} />
                            </Disclosure>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Disclosure summary="+ Novo curso" className="mt-3">
                    <CourseForm departments={allDepartments} departmentId={d.id} />
                  </Disclosure>
                </section>
              ))}
              <div className="px-5 py-4">
                <Disclosure summary="+ Novo departamento">
                  <ActionForm action={saveDepartmentAction} submitLabel="Criar departamento" resetOnSuccess fieldLabels={STRUCTURE_LABELS} footerClassName="mt-3">
                    <input type="hidden" name="facultyId" value={f.id} />
                    <NameCode />
                  </ActionForm>
                </Disclosure>
              </div>
            </div>
          </Card>
        ))}

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Nova faculdade</h2>
          <ActionForm action={saveFacultyAction} submitLabel="Criar faculdade" resetOnSuccess fieldLabels={STRUCTURE_LABELS} className="mt-3" footerClassName="mt-3">
            <NameCode />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

function NameCode({ code = "", name = "" }: { code?: string; name?: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
      <FormField label="Código">
        <input name="code" className="field font-mono uppercase" defaultValue={code} />
      </FormField>
      <FormField label="Nome">
        <input name="name" className="field" defaultValue={name} />
      </FormField>
    </div>
  );
}

function CourseForm({
  departments,
  departmentId,
  course,
}: {
  departments: { id: string; name: string; faculty: string }[];
  departmentId?: string;
  course?: { id: string; departmentId: string; code: string; name: string; degree: string; durationYears: number };
}) {
  return (
    <ActionForm
      action={saveCourseAction}
      submitLabel={course ? "Guardar curso" : "Criar curso"}
      variant={course ? "quiet" : "primary"}
      resetOnSuccess={!course}
      fieldLabels={STRUCTURE_LABELS}
      footerClassName="mt-3"
    >
      {course && <input type="hidden" name="id" value={course.id} />}
      <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
        <FormField label="Código">
          <input name="code" className="field font-mono uppercase" defaultValue={course?.code} />
        </FormField>
        <FormField label="Nome do curso">
          <input name="name" className="field" defaultValue={course?.name} placeholder="Engenharia Informática" />
        </FormField>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_140px]">
        <FormField label="Departamento">
          <select name="departmentId" className="field" defaultValue={course?.departmentId ?? departmentId}>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.faculty}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Grau">
          <select name="degree" className="field" defaultValue={course?.degree ?? "Licenciatura"}>
            {DEGREES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </FormField>
        <FormField label="Duração (anos)">
          <input name="durationYears" className="field tabular" inputMode="numeric" defaultValue={course?.durationYears ?? 4} />
        </FormField>
      </div>
    </ActionForm>
  );
}
