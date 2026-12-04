import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getLesson } from "@/lib/dal/attendance";
import { discardDraftLessonAction, updateDraftLessonAction } from "@/app/actions/attendance";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader, PageHeader, Pill } from "@/components/ui";
import { AttendanceHistory } from "@/components/attendance-parts";
import { weekdayName } from "@/components/attendance-tables";
import { RollCall } from "@/components/roll-call";
import { hhmm } from "@/lib/attendance";
import { formatDate, formatDateTime } from "@/lib/locale";

export const metadata = { title: "Folha de presenças · Docente" };

export default async function LecturerLessonPage({ params }: PageProps<"/docente/presencas/aulas/[sessionId]">) {
  const viewer = await requireRole("lecturer");
  const { sessionId } = await params;
  const data = await getLesson(viewer, sessionId);
  if (!data || data.access !== "docente") notFound();
  const { lesson, offering: o, roster, mode, editDeadline, history, today } = data;
  const draft = lesson.status === "rascunho";

  return (
    <>
      <Link
        href={`/docente/presencas/${o.offeringId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
      >
        <ArrowLeft className="size-4" /> {o.discipline} · {o.classCode}
      </Link>
      <PageHeader
        eyebrow={`${o.discipline} · Turma ${o.classCode}`}
        title={`${weekdayName(lesson.sessionDate)}, ${formatDate(lesson.sessionDate)}`}
        description={
          <>
            {hhmm(lesson.startsAt)}
            {lesson.endsAt && `–${hhmm(lesson.endsAt)}`} · {lesson.kind === "pratica" ? "Aula prática" : "Aula teórica"} · {roster.length} estudantes
          </>
        }
        actions={draft ? <Pill t="warn">Rascunho</Pill> : <Pill t="pass">Submetida</Pill>}
      />

      {!draft && (
        <p className="mb-4 text-[14px] text-ink-2">
          Submetida em {formatDateTime(lesson.submittedAt!)}
          {data.submittedByName && <> por {data.submittedByName}</>}.{" "}
          {mode === "correcao" && editDeadline ? (
            <>Pode corrigir, com motivo, até {formatDateTime(editDeadline)}.</>
          ) : (
            <>O prazo de correcção terminou. Para corrigir uma presença, peça à Secretaria académica.</>
          )}
        </p>
      )}
      {data.formerCount > 0 && (
        <p className="mb-4 text-[13px] text-ink-3">
          {data.formerCount === 1 ? "1 estudante marcado nesta aula já não está inscrito" : `${data.formerCount} estudantes marcados nesta aula já não estão inscritos`}{" "}
          na disciplina; a marcação mantém-se no registo.
        </p>
      )}

      <Card className="mb-4 overflow-hidden">
        <RollCall
          key={lesson.id}
          sessionId={lesson.id}
          version={lesson.version}
          mode={mode}
          topic={lesson.topic ?? ""}
          roster={roster}
          canSubmit={lesson.sessionDate <= today}
        />
      </Card>

      {draft && (
        <Card className="mb-4">
          <details>
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block text-[15px] font-semibold text-ink">Data, horário ou eliminar</span>
                <span className="mt-0.5 block text-[13px] text-ink-3">Abriu a folha no dia errado, ou a aula não chegou a acontecer.</span>
              </span>
            </summary>
            <div className="grid gap-6 border-t border-line px-5 py-5">
              <ActionForm
                key={lesson.version}
                action={updateDraftLessonAction.bind(null, lesson.id, lesson.version)}
                submitLabel="Guardar data e horário"
                className="grid gap-4"
              >
                <div className="grid gap-4 sm:grid-cols-4">
                  <FormField label="Data">
                    <input type="date" name="date" required className="field" defaultValue={lesson.sessionDate} max={today} min={o.semesterStart} />
                  </FormField>
                  <FormField label="Início">
                    <input type="time" name="startsAt" required className="field" defaultValue={hhmm(lesson.startsAt)} />
                  </FormField>
                  <FormField label="Fim" required={false}>
                    <input type="time" name="endsAt" className="field" defaultValue={hhmm(lesson.endsAt)} />
                  </FormField>
                  <FormField label="Tipo">
                    <select name="kind" className="field" defaultValue={lesson.kind}>
                      <option value="teorica">Teórica</option>
                      <option value="pratica">Prática</option>
                    </select>
                  </FormField>
                </div>
                <input type="hidden" name="topic" value={lesson.topic ?? ""} />
              </ActionForm>
              <div className="border-t border-line pt-5">
                <ActionForm
                  action={discardDraftLessonAction.bind(null, lesson.id)}
                  submitLabel="Eliminar rascunho"
                  pendingLabel="A eliminar…"
                  variant="danger"
                  confirm="Eliminar esta folha de presenças? As marcações deste rascunho perdem-se. Fica registado que a eliminou."
                >
                  <p className="mb-3 text-[13px] text-ink-2">Só rascunhos. Uma aula submetida não se elimina.</p>
                </ActionForm>
              </div>
            </div>
          </details>
        </Card>
      )}

      <Card>
        <CardHeader title="Histórico da aula" subtitle="Quem abriu, submeteu e corrigiu, quando e porquê." />
        <div className="px-6 pb-6">
          <AttendanceHistory entries={history} />
        </div>
      </Card>
    </>
  );
}
