import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { listLecturerOfferings } from "@/lib/dal/attendance";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { formatDate } from "@/lib/locale";

export const metadata = { title: "Presenças · Docente" };

export default async function LecturerAttendancePage() {
  const viewer = await requireRole("lecturer");
  const offerings = await listLecturerOfferings(viewer);
  const current = offerings.filter((o) => o.isCurrent);
  const past = offerings.filter((o) => !o.isCurrent);

  return (
    <>
      <PageHeader
        eyebrow="Presenças"
        title="As suas turmas"
        description="Abra a folha de cada aula, marque quem esteve, guarde como rascunho e submeta. Os estudantes vêem as presenças assim que as submete."
      />
      <Group title={current[0] ? `${current[0].academicYear} · ${current[0].semester}` : "Semestre em curso"} offerings={current} empty="Não tem disciplinas atribuídas neste semestre." />
      {past.length > 0 && <Group title="Semestres anteriores" offerings={past} empty="" showSemester />}
    </>
  );
}

function Group({
  title,
  offerings,
  empty,
  showSemester = false,
}: {
  title: string;
  offerings: Awaited<ReturnType<typeof listLecturerOfferings>>;
  empty: string;
  showSemester?: boolean;
}) {
  return (
    <section className="mb-8">
      <p className="eyebrow mb-2 px-1">{title}</p>
      <Card>
        {offerings.length === 0 ? (
          <EmptyState title={empty} />
        ) : (
          <ul className="divide-y divide-line">
            {offerings.map((o) => (
              <li key={o.offeringId}>
                <Link
                  href={`/docente/presencas/${o.offeringId}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-canvas/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{o.discipline}</p>
                    <p className="text-[12px] text-ink-3">
                      Turma {o.classCode} · {o.course}
                      {showSemester && <> · {o.academicYear} · {o.semester}</>} · {o.enrolled} estudantes
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                    <span className="tabular">
                      {o.submitted} {o.submitted === 1 ? "aula submetida" : "aulas submetidas"}
                      {o.lastLesson && <span className="text-ink-3"> · última a {formatDate(o.lastLesson)}</span>}
                    </span>
                    {o.drafts > 0 && <Pill t="warn">{o.drafts === 1 ? "1 rascunho" : `${o.drafts} rascunhos`}</Pill>}
                    {o.atRisk > 0 && <Pill t="fail">{o.atRisk === 1 ? "1 estudante em risco" : `${o.atRisk} estudantes em risco`}</Pill>}
                  </div>
                  <ChevronRight className="size-4 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
