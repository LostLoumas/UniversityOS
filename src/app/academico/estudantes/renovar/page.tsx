import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getRenewalBatch, listRenewalGroups } from "@/lib/dal/renewal";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ordinalYear } from "@/lib/locale";
import { ruleText } from "@/lib/progression";
import { RenewBatch } from "./renew-batch";

export const metadata = { title: "Renovar matrículas · Área Académica" };

const UUID = /^[0-9a-f-]{36}$/i;

export default async function RenewPage({ searchParams }: PageProps<"/academico/estudantes/renovar">) {
  const viewer = await requirePermission("estudantes.registar");
  const sp = await searchParams;
  const turma = typeof sp.turma === "string" ? sp.turma : null;
  const curso = typeof sp.curso === "string" ? sp.curso : null;
  if ((turma && !UUID.test(turma)) || (curso && !UUID.test(curso))) notFound();
  if (turma || curso) return <Batch viewer={viewer} group={turma ? { classGroupId: turma } : { courseId: curso!, withoutTurma: true }} />;

  const { academicYear, groups } = await listRenewalGroups(viewer);
  return (
    <>
      <Back href="/academico/estudantes" label="Estudantes" />
      <PageHeader
        eyebrow="Secretaria académica"
        title="Renovar matrículas"
        description={
          academicYear
            ? `Estudantes com matrícula activa ainda sem matrícula em ${academicYear}, pela turma em que estavam. Abra uma turma para ver o ano sugerido a cada estudante e renovar.`
            : undefined
        }
      />
      <Card>
        {!academicYear ? (
          <EmptyState title="Sem ano lectivo actual">Defina o ano lectivo actual em Administração → Estrutura antes de renovar matrículas.</EmptyState>
        ) : groups.length === 0 ? (
          <EmptyState title={`Todas as matrículas de ${academicYear} estão renovadas`} />
        ) : (
          <ul className="divide-y divide-line">
            {groups.map((g) => (
              <li key={`${g.classGroupId ?? "sem"}-${g.courseId}`}>
                <Link
                  href={g.classGroupId ? `/academico/estudantes/renovar?turma=${g.classGroupId}` : `/academico/estudantes/renovar?curso=${g.courseId}`}
                  className="group flex items-center justify-between gap-4 px-5 py-4 hover:bg-canvas"
                >
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">
                      {g.code ? `Turma ${g.code}` : "Sem turma"}
                      {g.groupYear && <span className="font-normal text-ink-3"> · {g.groupYear}</span>}
                    </span>
                    <span className="block text-[13px] text-ink-2">
                      {g.course}
                      {g.yearOfStudy && ` · ${ordinalYear(g.yearOfStudy)}`}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3 text-[13px] text-ink-2 tabular">
                    {g.students === 1 ? "1 por renovar" : `${g.students} por renovar`}
                    <ChevronRight className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

async function Batch({ viewer, group }: { viewer: Parameters<typeof getRenewalBatch>[0]; group: Parameters<typeof getRenewalBatch>[1] }) {
  const batch = await getRenewalBatch(viewer, group);
  if (!batch) notFound();
  const { academicYear, course, label, students, classGroups, hasFeePlan, rule, durationYears } = batch;
  return (
    <>
      <Back href="/academico/estudantes/renovar" label="Renovar matrículas" />
      <PageHeader
        eyebrow={course ? `${course.name} · matrículas de ${academicYear}` : `Matrículas de ${academicYear}`}
        title={label ?? "Renovar matrículas"}
        description={`O ano sugerido conta as disciplinas do plano até ao ano do estudante${rule.by === "disciplinas" ? "" : ", com os seus créditos"}: em atraso (fez e não teve aprovação em nenhuma época) e sem nota publicada. ${ruleText(rule)} (em Definições). Os casos a confirmar ficam por escolher.`}
      />
      {course && classGroups.length === 0 && (
        <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
          <strong className="font-semibold">Ainda não há turmas de {academicYear}.</strong> Crie-as em Administração → Estrutura, ou renove agora com a turma por atribuir.
        </p>
      )}
      <Card>
        <CardHeader
          title={students.length === 1 ? "1 estudante por renovar" : `${students.length} estudantes por renovar`}
          subtitle="Escolha quem renovar, o ano e a turma de cada um."
        />
        {students.length === 0 ? (
          <EmptyState title="Nenhum estudante por renovar">
            <Link href="/academico/estudantes/renovar" className="font-semibold text-rio">
              Ver as outras turmas
            </Link>
          </EmptyState>
        ) : (
          <RenewBatch students={students} groups={classGroups} showCredits={rule.by !== "disciplinas"} durationYears={durationYears} academicYear={academicYear} hasFeePlan={hasFeePlan} />
        )}
      </Card>
    </>
  );
}

function Back({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2 hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> {label}
    </Link>
  );
}
