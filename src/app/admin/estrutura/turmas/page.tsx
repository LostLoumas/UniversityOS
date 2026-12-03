import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { getOrganisation, listClassGroups } from "@/lib/dal/structure";
import { createClassGroupAction } from "@/app/actions/structure";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, EmptyState, PageHeader, Pill, Segmented } from "@/components/ui";
import { REGIME_LABEL } from "@/lib/locale";
import { SHIFT_LABEL, StructureTabs, STRUCTURE_LABELS } from "../parts";

export const metadata = { title: "Turmas e docentes · Administração" };


export default async function ClassGroupsPage({ searchParams }: PageProps<"/admin/estrutura/turmas">) {
  const viewer = await requirePermission("admin.estrutura");
  const { ano } = await searchParams;
  const [{ years, year, groups }, faculties] = await Promise.all([
    listClassGroups(viewer, typeof ano === "string" ? ano : undefined),
    getOrganisation(viewer),
  ]);
  const courses = faculties.flatMap((f) => f.departments.flatMap((d) => d.courses));
  const maxYears = Math.max(1, ...courses.map((c) => c.durationYears));

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Turmas e docentes"
        description="Cada turma abre as disciplinas do seu ano no plano curricular, com pauta própria. Atribua um docente a cada disciplina para ele poder lançar as notas."
      />
      <StructureTabs active="turmas" />

      {years.length > 1 && year && (
        <div>
          <Segmented
            active={year.id}
            items={years.map((y) => ({ key: y.id, label: y.label, href: `/admin/estrutura/turmas?ano=${y.id}` }))}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="overflow-hidden">
          {groups.length === 0 ? (
            <EmptyState title={year ? `Sem turmas em ${year.label}` : "Ainda sem anos lectivos"}>
              {year ? "Crie a primeira turma ao lado." : "Crie primeiro um ano lectivo no calendário."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-academic">
                <thead>
                  <tr>
                    <th>Turma</th>
                    <th>Curso</th>
                    <th>Regime</th>
                    <th className="text-right">Estudantes</th>
                    <th className="text-right">Disciplinas</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(({ group: g, course, students, offerings, unassigned }) => (
                    <tr key={g.id}>
                      <td>
                        <Link href={`/admin/estrutura/turmas/${g.id}`} className="font-mono font-semibold text-rio hover:text-rio-deep">
                          {g.code}
                        </Link>
                      </td>
                      <td>
                        {course} <span className="text-ink-3">· {g.yearOfStudy}.º ano</span>
                      </td>
                      <td className="text-[13px] text-ink-2">
                        {REGIME_LABEL[g.regime]} · {SHIFT_LABEL[g.shift]}
                      </td>
                      <td className="text-right tabular">{students}</td>
                      <td className="text-right">
                        {offerings === 0 ? (
                          <Pill t="warn">Por abrir</Pill>
                        ) : unassigned > 0 ? (
                          <Pill t="warn">{unassigned} sem docente</Pill>
                        ) : (
                          <span className="tabular">{offerings}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {year && (
          <Card className="h-fit p-5">
            <h2 className="text-[15px] font-semibold">Nova turma em {year.label}</h2>
            <ActionForm
              action={createClassGroupAction}
              submitLabel="Criar turma"
              resetOnSuccess
              fieldLabels={STRUCTURE_LABELS}
              className="mt-4"
              footerClassName="mt-4"
            >
              <input type="hidden" name="academicYearId" value={year.id} />
              <div className="grid gap-3">
                <FormField label="Curso">
                  <select name="courseId" className="field" defaultValue="">
                    <option value="" disabled>
                      Escolha…
                    </option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label="Ano">
                    <select name="yearOfStudy" className="field" defaultValue={1}>
                      {Array.from({ length: maxYears }, (_, i) => (
                        <option key={i} value={i + 1}>
                          {i + 1}.º ano
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Código" hint="Ex.: EI1-M1">
                    <input name="code" className="field font-mono uppercase" />
                  </FormField>
                </div>
                <FormField label="Regime">
                  <select name="regime" className="field" defaultValue="regular">
                    {Object.entries(REGIME_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Turno">
                  <select name="shift" className="field" defaultValue="manha">
                    {Object.entries(SHIFT_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
