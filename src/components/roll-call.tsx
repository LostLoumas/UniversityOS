"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, Send } from "lucide-react";
import { saveRollCallAction, type RollCallResult } from "@/app/actions/attendance";
import { ATTENDANCE_LABEL, ATTENDANCE_MARKS, ATTENDANCE_SHORT, JUSTIFICATION_LABEL, type AttendanceMark } from "@/lib/attendance";
import { MARK_CLASS } from "./attendance-parts";

export type RollCallRow = {
  studentId: string;
  studentNumber: string;
  fullName: string;
  status: AttendanceMark | null;
  note: string;
  justification: { status: "pendente" | "aceite" | "recusada" } | null;
};

type Mark = { status: AttendanceMark | null; note: string };

const TALLY_LABEL: Record<AttendanceMark, string> = { presente: "presentes", atraso: "atrasos", falta: "faltas", justificada: "justificadas" };

/**
 * The roll call of one lesson, as on a paper register: one row per student,
 * four marks. Drafts save freely; a submitted lesson takes corrections with a
 * reason. The lesson's version travels with every save so two people can't
 * overwrite each other.
 */
export function RollCall({
  sessionId,
  version: initialVersion,
  mode,
  topic: initialTopic,
  roster,
  canSubmit,
}: {
  sessionId: string;
  version: number;
  /** rascunho: the docente's draft; correcao / secretaria: changes to a submitted lesson, with reason; null: read only. */
  mode: "rascunho" | "correcao" | "secretaria" | null;
  topic: string;
  roster: RollCallRow[];
  /** False for a lesson dated in the future. */
  canSubmit: boolean;
}) {
  const router = useRouter();
  const initial = useMemo(
    () => Object.fromEntries(roster.map((r) => [r.studentId, { status: r.status, note: r.note }])) as Record<string, Mark>,
    [roster],
  );
  const [saved, setSaved] = useState(initial);
  const [marks, setMarks] = useState(initial);
  const [savedTopic, setSavedTopic] = useState(initialTopic);
  const [topic, setTopic] = useState(initialTopic);
  const [reason, setReason] = useState("");
  const [version, setVersion] = useState(initialVersion);
  const [result, setResult] = useState<RollCallResult>({});
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  const editable = mode !== null;
  const submitted = mode === "correcao" || mode === "secretaria";
  const dirtyIds = roster
    .map((r) => r.studentId)
    .filter((id) => marks[id].status !== saved[id].status || marks[id].note.trim() !== saved[id].note.trim());
  const topicDirty = topic.trim() !== savedTopic.trim();
  const dirty = dirtyIds.length > 0 || topicDirty;
  const unmarked = roster.filter((r) => !marks[r.studentId].status).length;
  const tally = Object.fromEntries(ATTENDANCE_MARKS.map((k) => [k, roster.filter((r) => marks[r.studentId].status === k).length])) as Record<
    AttendanceMark,
    number
  >;
  const reasonMissing = submitted && dirty && reason.trim().length < 5;

  const set = (id: string, patch: Partial<Mark>) => {
    setResult({});
    setMarks((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const markRestPresent = () => {
    setResult({});
    setMarks((prev) => Object.fromEntries(Object.entries(prev).map(([id, m]) => [id, m.status ? m : { ...m, status: "presente" }])));
  };

  const send = (submit: boolean) =>
    start(async () => {
      setConfirming(false);
      const r = await saveRollCallAction(sessionId, {
        version,
        marks: dirtyIds.map((id) => ({ studentId: id, status: marks[id].status, note: marks[id].note })),
        topic,
        reason: submitted ? reason : undefined,
        submit,
      });
      setResult(r);
      if (r.version) {
        setVersion(r.version);
        setSaved(marks);
        setSavedTopic(topic);
        setReason("");
        router.refresh();
      }
    });

  return (
    <div>
      <div className="border-b border-line px-5 py-4">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Sumário</span>
          {editable ? (
            <input
              className="field"
              value={topic}
              maxLength={500}
              onChange={(e) => {
                setResult({});
                setTopic(e.target.value);
              }}
              placeholder="O que foi dado nesta aula"
            />
          ) : (
            <span className="block text-[14px] text-ink">{topic || <span className="text-ink-3">Sem sumário.</span>}</span>
          )}
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3 text-[13px] text-ink-2" aria-live="polite">
        {ATTENDANCE_MARKS.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5 tabular">
            <span className={`inline-grid size-5 place-items-center rounded font-mono text-[11px] font-semibold ${MARK_CLASS[k]}`} aria-hidden>
              {ATTENDANCE_SHORT[k]}
            </span>
            {tally[k]} {TALLY_LABEL[k]}
          </span>
        ))}
        {unmarked > 0 && <span className="font-semibold text-warn tabular">{unmarked} por marcar</span>}
        {editable && unmarked > 0 && (
          <button type="button" className="btn btn-quiet ml-auto h-8 px-3 text-[13px]" onClick={markRestPresent}>
            <CheckCheck className="size-4" /> Marcar os restantes como presentes
          </button>
        )}
      </div>

      <ul className="divide-y divide-line">
        {roster.map((r) => {
          const m = marks[r.studentId];
          const changed = dirtyIds.includes(r.studentId);
          return (
            <li key={r.studentId} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5 ${changed ? "bg-warn-soft/40" : ""}`}>
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-[14px] text-ink">{r.fullName}</p>
                <p className="font-mono text-[12px] text-ink-3">
                  {r.studentNumber}
                  {r.justification && (
                    <span className="ml-2 font-sans">· Justificação {JUSTIFICATION_LABEL[r.justification.status].toLowerCase()}</span>
                  )}
                </p>
              </div>
              {editable ? (
                <>
                  <input
                    aria-label={`Observação sobre ${r.fullName}`}
                    className="field hidden h-9 w-44 text-[13px] md:block"
                    placeholder="Observação"
                    maxLength={200}
                    value={m.note}
                    onChange={(e) => set(r.studentId, { note: e.target.value })}
                  />
                  <div role="group" aria-label={`Presença de ${r.fullName}`} className="flex gap-1.5">
                    {ATTENDANCE_MARKS.map((k) => {
                      const on = m.status === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={on}
                          aria-label={ATTENDANCE_LABEL[k]}
                          title={ATTENDANCE_LABEL[k]}
                          onClick={() => set(r.studentId, { status: on && mode === "rascunho" ? null : k })}
                          className={`grid size-10 place-items-center rounded-lg border font-mono text-[14px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rio ${
                            on ? `${MARK_CLASS[k]} border-transparent` : "border-line-strong bg-surface text-ink-2 hover:bg-sunken"
                          }`}
                        >
                          {ATTENDANCE_SHORT[k]}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <span className="inline-flex items-center gap-2 text-[13px]">
                  {m.note && <span className="text-ink-3">{m.note}</span>}
                  {m.status ? (
                    <span className={`rounded-md px-2 py-0.5 text-[12px] font-semibold ${MARK_CLASS[m.status]}`}>{ATTENDANCE_LABEL[m.status]}</span>
                  ) : (
                    <span className="text-ink-3">Sem marcação</span>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {editable && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-surface/95 px-5 py-4 backdrop-blur">
          {submitted && dirty && (
            <label className="mb-3 block">
              <span className="mb-1.5 block text-[13px] font-semibold text-warn">
                Esta aula já foi submetida. Indique o motivo da correcção: fica no histórico e o estudante é avisado.
              </span>
              <input
                className="field"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: chegou com guia de transporte; marcado por engano"
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <p className="mr-auto text-[13px] text-ink-2" aria-live="polite">
              {result.error ? (
                <span role="alert" className="font-semibold text-fail">
                  {result.error}
                </span>
              ) : result.ok && !dirty ? (
                <span role="status" className="font-semibold text-pass">
                  {result.ok}
                </span>
              ) : dirty ? (
                `${dirtyIds.length + (topicDirty ? 1 : 0)} ${dirtyIds.length + (topicDirty ? 1 : 0) === 1 ? "alteração" : "alterações"} por guardar`
              ) : mode === "rascunho" ? (
                unmarked ? "Rascunho guardado. Marque todos os estudantes para submeter." : "Todos marcados. Pode submeter."
              ) : (
                "Sem alterações."
              )}
            </p>
            {mode === "rascunho" ? (
              <>
                <button type="button" className="btn btn-quiet" disabled={pending || !dirty} onClick={() => send(false)}>
                  {pending && !confirming ? "A guardar…" : "Guardar rascunho"}
                </button>
                {confirming ? (
                  <span className="flex flex-wrap items-center gap-2 rounded-xl bg-rio-soft px-3 py-1.5 text-[13px] text-rio">
                    Os estudantes passam a ver estas presenças.
                    <button type="button" className="btn btn-primary h-8 px-3" onClick={() => send(true)} disabled={pending}>
                      Confirmar
                    </button>
                    <button type="button" className="text-[13px] font-semibold text-ink-2" onClick={() => setConfirming(false)}>
                      Cancelar
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pending || unmarked > 0 || !canSubmit}
                    onClick={() => setConfirming(true)}
                    title={!canSubmit ? "A aula ainda não aconteceu" : unmarked > 0 ? "Marque todos os estudantes antes de submeter" : undefined}
                  >
                    <Send className="size-4" /> Submeter presenças
                  </button>
                )}
              </>
            ) : (
              <button type="button" className="btn btn-primary" disabled={pending || !dirty || reasonMissing} onClick={() => send(false)}>
                {pending ? "A guardar…" : "Guardar correcções"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
