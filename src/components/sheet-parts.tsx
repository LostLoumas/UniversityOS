import { Pill, type Tone } from "@/components/ui";
import { formatDateTime, SHEET_STATUS_LABEL } from "@/lib/locale";

type Status = keyof typeof SHEET_STATUS_LABEL;

const STATUS_TONE: Record<Status, Tone> = {
  rascunho: "neutral",
  submetida: "warn",
  validada: "rio",
  publicada: "pass",
  devolvida: "fail",
};

export function SheetStatusPill({ status }: { status: Status }) {
  return <Pill t={STATUS_TONE[status]}>{SHEET_STATUS_LABEL[status]}</Pill>;
}

/** The workflow as a five-step track, so everyone sees where a pauta stands. */
export function WorkflowTrack({ status }: { status: Status }) {
  const steps = [
    ["rascunho", "Lançamento"],
    ["submetida", "Submissão"],
    ["validada", "Validação"],
    ["publicada", "Publicação"],
  ] as const;
  const order = { rascunho: 0, devolvida: 0, submetida: 1, validada: 2, publicada: 3 } as const;
  const at = order[status];
  return (
    <ol className="flex items-center gap-2 text-[12px] font-semibold" aria-label="Estado da pauta">
      {steps.map(([key, label], i) => {
        const done = i < at || status === "publicada";
        const current = i === at && status !== "publicada";
        return (
          <li key={key} className="flex items-center gap-2">
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                done
                  ? "bg-pass-soft text-pass"
                  : current
                    ? status === "devolvida"
                      ? "bg-fail-soft text-fail"
                      : "bg-rio text-white"
                    : "bg-sunken text-ink-3"
              }`}
              aria-current={current ? "step" : undefined}
            >
              {current && status === "devolvida" ? "Devolvida" : label}
            </span>
            {i < steps.length - 1 && <span className="h-px w-4 bg-line-strong" />}
          </li>
        );
      })}
    </ol>
  );
}

const ACTION_LABEL = {
  lancamento: "lançou",
  alteracao: "alterou",
  submissao: "submeteu a pauta",
  validacao: "validou a pauta",
  publicacao: "publicou a pauta",
  devolucao: "devolveu a pauta",
  transferencia: "mudou de turma",
  remocao: "retirou da pauta",
  desistencia: "desistiu do exame",
  readmissao: "voltou a admitir",
} as const;

const FIELD_LABEL: Record<string, string> = {
  continuous: "avaliação",
  exam: "exame",
  examAbsent: "falta a exame",
};

type AuditEntry = {
  entry: {
    id: string;
    action: keyof typeof ACTION_LABEL;
    field: string | null;
    oldValue: string | null;
    newValue: string | null;
    reason: string | null;
    createdAt: Date;
  };
  actor: string;
  student: string | null;
};

/** Grade history: who changed what, when, and why. */
export function AuditLog({ entries, limit = 40 }: { entries: AuditEntry[]; limit?: number }) {
  const shown = entries.slice(0, limit);
  return (
    <ol className="relative space-y-4 border-l border-line pl-5">
      {shown.map(({ entry: e, actor, student }) => {
        const isTransition = !e.field;
        return (
          <li key={e.id} className="relative">
            <span
              className={`absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-surface ${
                e.action === "devolucao"
                  ? "bg-fail"
                  : e.action === "alteracao"
                    ? "bg-warn"
                    : isTransition
                      ? "bg-rio"
                      : "bg-line-strong"
              }`}
            />
            <p className="text-[14px] text-ink">
              <b className="font-semibold">{actor}</b>
              {e.action === "desistencia" && e.newValue === "registada" ? (
                <>
                  {" "}
                  registou a desistência de <span className="font-mono">{e.oldValue}</span>
                </>
              ) : e.action === "desistencia" ? (
                <>
                  {" "}
                  (<span className="font-mono">{e.oldValue}</span>) {ACTION_LABEL.desistencia}
                </>
              ) : (
                <> {ACTION_LABEL[e.action]}</>
              )}
              {e.action === "remocao" || e.action === "readmissao" ? (
                <>
                  {" "}
                  <span className="font-mono">{e.action === "remocao" ? e.oldValue : e.newValue}</span>
                </>
              ) : e.action === "transferencia" ? (
                <>
                  {" "}
                  <span className="font-mono">{student}</span>, com as notas: <span className="font-mono">{e.oldValue}</span> →{" "}
                  <span className="font-mono font-semibold">{e.newValue}</span>
                </>
              ) : e.field && e.action !== "desistencia" && (
                <>
                  {" "}
                  {FIELD_LABEL[e.field] ?? e.field} de <span className="font-mono">{student}</span>:{" "}
                  {e.oldValue !== null && <span className="font-mono text-ink-3 line-through">{e.oldValue}</span>}{" "}
                  <span className="font-mono font-semibold">{e.newValue ?? "—"}</span>
                </>
              )}
            </p>
            {e.reason && <p className="mt-0.5 text-[13px] text-ink-2">Motivo: “{e.reason}”</p>}
            <p className="text-[12px] text-ink-3">{formatDateTime(e.createdAt)}</p>
          </li>
        );
      })}
      {entries.length > limit && (
        <li className="text-[12px] text-ink-3">+ {entries.length - limit} registos anteriores</li>
      )}
    </ol>
  );
}
