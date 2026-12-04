import {
  ATTENDANCE_LABEL,
  ATTENDANCE_SHORT,
  formatRate,
  STANDING_LABEL,
  type AttendanceMark,
  type AttendanceStanding,
  type AttendanceSummary,
} from "@/lib/attendance";
import { formatDateTime } from "@/lib/locale";
import { Pill, type Tone } from "@/components/ui";

export const MARK_TONE: Record<AttendanceMark, Tone> = {
  presente: "pass",
  atraso: "warn",
  falta: "fail",
  justificada: "rio",
};

/** Colours of the one-letter marks, shared with the roll call buttons. */
export const MARK_CLASS: Record<AttendanceMark, string> = {
  presente: "bg-pass text-white",
  atraso: "bg-warn text-white",
  falta: "bg-fail text-white",
  justificada: "bg-rio text-white",
};

export function MarkPill({ status }: { status: AttendanceMark | null }) {
  if (!status) return <Pill>Sem marcação</Pill>;
  return <Pill t={MARK_TONE[status]}>{ATTENDANCE_LABEL[status]}</Pill>;
}

/** The one-letter mark, as on a paper register, with its name for screen readers. */
export function MarkLetter({ status }: { status: AttendanceMark }) {
  return (
    <span
      title={ATTENDANCE_LABEL[status]}
      className={`inline-grid size-6 place-items-center rounded-md font-mono text-[12px] font-semibold ${MARK_CLASS[status]}`}
    >
      <span aria-hidden>{ATTENDANCE_SHORT[status]}</span>
      <span className="sr-only">{ATTENDANCE_LABEL[status]}</span>
    </span>
  );
}

export function StandingPill({ standing, lessons }: { standing: AttendanceStanding; lessons?: number }) {
  if (lessons === 0) return <Pill>Sem aulas</Pill>;
  return <Pill t={standing === "limite" ? "fail" : standing === "aviso" ? "warn" : "pass"}>{STANDING_LABEL[standing]}</Pill>;
}

/** A bar with the minimum and the warning level marked on it. */
export function RateBar({ rate, minPercent, warningPercent }: { rate: number | null; minPercent: number; warningPercent: number }) {
  const pct = rate === null ? 0 : Math.max(0, Math.min(100, rate * 100));
  const fill = rate === null ? "" : pct < minPercent ? "bg-fail" : pct < warningPercent ? "bg-warn" : "bg-pass";
  return (
    <div className="relative h-1.5 rounded-full bg-sunken" aria-hidden>
      {rate !== null && <div className={`ruler-fill absolute inset-y-0 left-0 rounded-full ${fill}`} style={{ width: `${pct}%` }} />}
      <div className="absolute -top-1 h-3.5 w-px bg-ink-2" style={{ left: `${minPercent}%` }} />
      {warningPercent > minPercent && <div className="absolute -top-0.5 h-2.5 w-px bg-ink-3" style={{ left: `${warningPercent}%` }} />}
    </div>
  );
}

/** "12 presenças · 1 atraso · 2 faltas · 1 justificada · 16 aulas" */
export function CountsLine({ summary, className = "" }: { summary: Pick<AttendanceSummary, "presente" | "atraso" | "falta" | "justificada" | "total">; className?: string }) {
  const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  return (
    <p className={`text-[12px] text-ink-3 tabular ${className}`}>
      {n(summary.presente, "presença", "presenças")} · {n(summary.atraso, "atraso", "atrasos")} · {n(summary.falta, "falta", "faltas")} ·{" "}
      {n(summary.justificada, "justificada", "justificadas")} · {n(summary.total, "aula", "aulas")}
    </p>
  );
}

export function RateFigure({ rate, standing, className = "" }: { rate: number | null; standing: AttendanceStanding; className?: string }) {
  return (
    <span className={`font-semibold tabular ${rate === null ? "text-ink-3" : standing === "limite" ? "text-fail" : standing === "aviso" ? "text-warn" : "text-ink"} ${className}`}>
      {formatRate(rate)}
    </span>
  );
}

type HistoryEntry = {
  id: string;
  action: "criacao" | "submissao" | "alteracao" | "justificacao" | "dados_aula";
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
  at: Date;
  actorName: string;
  studentName: string | null;
};

const markName = (v: string | null) => (v && v in ATTENDANCE_LABEL ? ATTENDANCE_LABEL[v as AttendanceMark] : (v ?? "sem marcação"));

function describe(e: HistoryEntry) {
  switch (e.action) {
    case "criacao":
      return "abriu a folha de presenças";
    case "submissao":
      return "submeteu as presenças";
    case "dados_aula":
      return "alterou o sumário";
    case "alteracao":
      return (
        <>
          alterou a presença de <b className="font-semibold">{e.studentName}</b>:{" "}
          <span className="text-ink-3 line-through">{markName(e.oldValue)}</span> → <b className="font-semibold">{markName(e.newValue)}</b>
        </>
      );
    case "justificacao":
      if (e.newValue === "pedido") return "pediu a justificação da falta";
      if (e.newValue === "recusada")
        return (
          <>
            recusou a justificação de <b className="font-semibold">{e.studentName}</b>
          </>
        );
      return (
        <>
          aceitou a justificação de <b className="font-semibold">{e.studentName}</b>
          {e.oldValue && ": falta → falta justificada"}
        </>
      );
  }
}

/** The lesson's history: opened, submitted, every later change with who, when and why. */
export function AttendanceHistory({ entries }: { entries: HistoryEntry[] }) {
  if (!entries.length) return <p className="text-[14px] text-ink-3">Sem registos.</p>;
  return (
    <ol className="relative space-y-4 border-l border-line pl-5">
      {entries.map((e) => (
        <li key={e.id} className="relative">
          <span
            className={`absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-surface ${
              e.action === "alteracao" || e.action === "dados_aula"
                ? "bg-warn"
                : e.action === "submissao"
                  ? "bg-rio"
                  : e.action === "justificacao"
                    ? "bg-pass"
                    : "bg-line-strong"
            }`}
          />
          <p className="text-[14px] text-ink">
            <b className="font-semibold">{e.actorName}</b> {describe(e)}
          </p>
          {e.reason && (
            <p className="mt-0.5 text-[13px] text-ink-2">
              {e.action === "justificacao" && e.newValue === "pedido" ? "Motivo do estudante" : "Motivo"}: “{e.reason}”
            </p>
          )}
          <p className="text-[12px] text-ink-3">{formatDateTime(e.at)}</p>
        </li>
      ))}
    </ol>
  );
}
