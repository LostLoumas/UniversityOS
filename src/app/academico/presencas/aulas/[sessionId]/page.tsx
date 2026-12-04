import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getLesson } from "@/lib/dal/attendance";
import { Card, CardHeader, PageHeader, Pill } from "@/components/ui";
import { AttendanceHistory } from "@/components/attendance-parts";
import { weekdayName } from "@/components/attendance-tables";
import { RollCall } from "@/components/roll-call";
import { hhmm } from "@/lib/attendance";
import { formatDate, formatDateTime } from "@/lib/locale";

export const metadata = { title: "Folha de presenças · Área Académica" };

export default async function AcademicLessonPage({ params }: PageProps<"/academico/presencas/aulas/[sessionId]">) {
  const viewer = await requirePermission("presencas.consultar", "presencas.gerir");
  const { sessionId } = await params;
  const data = await getLesson(viewer, sessionId);
  // The docente's own lessons open in the docente area; drafts are not shown here.
  if (!data || data.access === "docente") notFound();
  const { lesson, offering: o, roster, mode, history } = data;

  return (
    <>
      <Link
        href={`/academico/presencas?disciplina=${o.offeringId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
      >
        <ArrowLeft className="size-4" /> {o.discipline} · {o.classCode}
      </Link>
      <PageHeader
        eyebrow={`${o.course} · ${o.discipline} · Turma ${o.classCode}`}
        title={`${weekdayName(lesson.sessionDate)}, ${formatDate(lesson.sessionDate)}`}
        description={
          <>
            {hhmm(lesson.startsAt)}
            {lesson.endsAt && `–${hhmm(lesson.endsAt)}`} · {lesson.kind === "pratica" ? "Aula prática" : "Aula teórica"} · Docente:{" "}
            {o.lecturerName ?? "—"}
          </>
        }
        actions={<Pill t="pass">Submetida</Pill>}
      />
      <p className="mb-4 text-[14px] text-ink-2">
        Submetida em {formatDateTime(lesson.submittedAt!)}
        {data.submittedByName && <> por {data.submittedByName}</>}.{" "}
        {mode === "secretaria"
          ? "Pode corrigir uma presença, com motivo; fica no histórico e o estudante é avisado."
          : "Só consulta. Corrigir presenças requer a permissão de gerir presenças."}
      </p>

      <Card className="mb-4 overflow-hidden">
        <RollCall key={lesson.id} sessionId={lesson.id} version={lesson.version} mode={mode} topic={lesson.topic ?? ""} roster={roster} canSubmit={false} />
      </Card>

      <Card>
        <CardHeader title="Histórico da aula" subtitle="Quem abriu, submeteu e corrigiu, quando e porquê." />
        <div className="px-6 pb-6">
          <AttendanceHistory entries={history} />
        </div>
      </Card>
    </>
  );
}
