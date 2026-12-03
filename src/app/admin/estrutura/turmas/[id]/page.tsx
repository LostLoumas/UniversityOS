import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { getClassGroup } from "@/lib/dal/structure";
import { assignLecturerAction, generateOfferingsAction } from "@/app/actions/structure";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill, TextLink } from "@/components/ui";
import { REGIME_LABEL, SHEET_STATUS_LABEL } from "@/lib/locale";
import { RemoveButton, SHIFT_LABEL } from "../../parts";

export const metadata = { title: "Turma · Administração" };

export default async function ClassGroupPage({ params }: PageProps<"/admin/estrutura/turmas/[id]">) {
  const viewer = await requirePermission("admin.estrutura");
  const { id } = await params;
  const data = await getClassGroup(viewer, id);
  if (!data) notFound();
  const { group, course, year, offerings, missing, curriculumSize, lecturers, students } = data;

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href={`/admin/estrutura/turmas?ano=${year.id}`}>← Turmas de {year.label}</TextLink>}
        title={`Turma ${group.code}`}
        description={`${course.name} · ${group.yearOfStudy}.º ano · ${REGIME_LABEL[group.regime]}, ${SHIFT_LABEL[group.shift].toLowerCase()} · ${students} estudantes`}
      />

      <div className="space-y-6">
        {missing > 0 && (
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="max-w-xl">
              <h2 className="text-[15px] font-semibold">
                {missing === curriculumSize ? "Disciplinas por abrir" : `${missing} disciplinas do plano por abrir`}
              </h2>
              <p className="mt-1 text-[13px] text-ink-2">
                Abre as disciplinas do {group.yearOfStudy}.º ano do plano de {course.name}, cada uma com a sua pauta, e inscreve nelas os
                estudantes da turma.
              </p>
            </div>
            <ActionForm action={generateOfferingsAction.bind(null, group.id)} submitLabel="Abrir disciplinas do plano" pendingLabel="A abrir…" />
          </Card>
        )}
        {curriculumSize === 0 && (
          <Card className="p-5 text-[14px] text-ink-2">
            O plano de {course.name} não tem disciplinas no {group.yearOfStudy}.º ano.{" "}
            <TextLink href={`/admin/estrutura/cursos/${course.id}`}>Editar o plano curricular</TextLink>
          </Card>
        )}

        <Card className="overflow-hidden">
          <CardHeader title="Disciplinas e docentes" />
          {offerings.length === 0 ? (
            <EmptyState title="Sem disciplinas abertas">Abra as disciplinas do plano para atribuir docentes.</EmptyState>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {offerings.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <p className="text-[14px]">
                      <span className="mr-2 font-mono text-[12px] text-ink-3">{o.code}</span>
                      {o.name}
                    </p>
                    <p className="mt-0.5 text-[12px] text-ink-3">
                      {o.semester}
                      {o.sheetStatus && <> · Pauta: {SHEET_STATUS_LABEL[o.sheetStatus as keyof typeof SHEET_STATUS_LABEL]}</>}
                      {!o.lecturerId && (
                        <>
                          {" "}
                          · <Pill t="warn">Sem docente</Pill>
                        </>
                      )}
                    </p>
                  </div>
                  <ActionForm action={assignLecturerAction.bind(null, o.id)} submitLabel="Atribuir" variant="quiet" className="flex items-center gap-2" footerClassName="">
                    <label className="sr-only" htmlFor={`lecturer-${o.id}`}>
                      Docente de {o.name}
                    </label>
                    <select id={`lecturer-${o.id}`} name="lecturerId" className="field min-w-56" defaultValue={o.lecturerId ?? ""}>
                      <option value="">Sem docente</option>
                      {lecturers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title ? `${l.title} ` : ""}
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
          {lecturers.length === 0 && offerings.length > 0 && (
            <p className="border-t border-line px-5 py-3 text-[13px] text-ink-3">
              Não há docentes activos. <Link href="/admin/utilizadores/novo" className="font-semibold text-rio">Criar conta de docente</Link>
            </p>
          )}
        </Card>

        {offerings.length === 0 && students === 0 && (
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold">Remover turma</h2>
            <p className="mt-1 text-[13px] text-ink-3">Possível enquanto não tiver estudantes nem disciplinas abertas.</p>
            <RemoveButton kind="turma" id={group.id} name={`a turma ${group.code}`} />
          </Card>
        )}
      </div>
    </>
  );
}
