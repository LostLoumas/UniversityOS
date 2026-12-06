"use client";

import { useMemo, useState, useTransition } from "react";
import { Send } from "lucide-react";
import { saveGradesAction, submitSheetAction, type ActionResult } from "@/app/actions/grades";
import { computeFor, isValidGrade, type Epoch, type GradingRules } from "@/lib/grading";
import { GradeRuler } from "@/components/grade-ruler";
import { ResultPill, formatGrade } from "@/components/ui";
import { formatRate } from "@/lib/attendance";

export type RosterRow = {
  studentId: string;
  number: string;
  name: string;
  continuous: number | null;
  exam: number | null;
  examAbsent: boolean;
  /** Below the attendance minimum: no exam. */
  excludedForAbsence: boolean;
  attendanceRate: number | null;
  /** Below the minimum, but admitted to the exam by the Secretaria. */
  admittedDespiteAbsences?: boolean;
  /** A resit whose fee the student hasn't paid yet. */
  feeOwed?: boolean;
  /** The university requires the fee paid first: only the absence until then. */
  examLocked?: boolean;
};

type Draft = { continuous: string; exam: string; examAbsent: boolean };

const toText = (v: number | null) => (v === null ? "" : formatGrade(v));
/** Accepts "14", "14,5" or "14.5". */
const parse = (v: string): number | null | "invalid" => {
  const t = v.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : "invalid";
};

export function GradeEntry({
  sheetId,
  roster,
  rules,
  editable,
  epoch = "normal",
}: {
  sheetId: string;
  roster: RosterRow[];
  rules: GradingRules;
  editable: boolean;
  /** In a recurso or época especial only the exam is entered. */
  epoch?: Epoch;
}) {
  const resit = epoch !== "normal";
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      roster.map((r) => [r.studentId, { continuous: toText(r.continuous), exam: toText(r.exam), examAbsent: r.examAbsent }]),
    ),
  );
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<ActionResult>({});
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  const rows = useMemo(
    () =>
      roster.map((r) => {
        const d = drafts[r.studentId];
        const c = parse(d.continuous);
        const e = parse(d.exam);
        const invalid =
          c === "invalid" ||
          e === "invalid" ||
          (c !== null && !isValidGrade(c, rules)) ||
          (e !== null && !isValidGrade(e, rules));
        const continuous = c === "invalid" ? null : c;
        const exam = d.examAbsent || e === "invalid" ? null : e;
        const changed =
          continuous !== r.continuous || exam !== (r.examAbsent ? null : r.exam) || d.examAbsent !== r.examAbsent;
        const correction =
          changed &&
          ((r.continuous !== null && continuous !== r.continuous) ||
            (r.exam !== null && exam !== r.exam) ||
            (r.examAbsent && !d.examAbsent));
        return {
          ...r,
          draft: d,
          invalid,
          changed,
          correction,
          outcome: computeFor(epoch, { continuous, exam, examAbsent: d.examAbsent, excludedForAbsence: r.excludedForAbsence }, rules),
          entry: { studentId: r.studentId, continuous, exam, examAbsent: d.examAbsent },
        };
      }),
    [roster, drafts, rules, epoch],
  );

  const dirty = rows.filter((r) => r.changed);
  const invalid = rows.some((r) => r.invalid);
  const needsReason = rows.some((r) => r.correction);
  const pendingCount = rows.filter((r) => r.outcome.result === "pendente").length;

  const set = (id: string, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const save = () =>
    start(async () => {
      setResult(await saveGradesAction(sheetId, dirty.map((r) => r.entry), reason));
    });

  const submit = () =>
    start(async () => {
      setConfirming(false);
      setResult(await submitSheetAction(sheetId));
    });

  const scale = `${rules.scaleMin} e ${rules.scaleMax}`;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="table-academic min-w-[720px]">
          <thead>
            <tr>
              <th>N.º</th>
              <th>Estudante</th>
              <th className="w-24 text-right">{resit ? "Avaliação (normal)" : "Avaliação"}</th>
              <th className="w-24 text-right">Exame</th>
              <th className="w-16 text-center">Faltou</th>
              <th className="w-16 text-right">Final</th>
              <th className="w-[120px]" aria-label="Régua" />
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.studentId} className={r.changed ? "bg-warn-soft/40" : undefined}>
                <td className="font-mono text-[13px]">{r.number}</td>
                <td className="text-[14px] whitespace-nowrap">
                  {r.name}
                  {r.excludedForAbsence && (
                    <span className="block text-[12px] text-fail">
                      Excluído do exame por faltas{r.attendanceRate !== null && <> · {formatRate(r.attendanceRate)} de presenças</>}
                    </span>
                  )}
                  {r.admittedDespiteAbsences && <span className="block text-[12px] text-rio">Admitido ao exame pela Secretaria, apesar das faltas</span>}
                  {r.feeOwed && (
                    <span className="block text-[12px] text-warn">{r.examLocked ? "Taxa por pagar: até pagar, só a falta" : "Taxa por pagar"}</span>
                  )}
                </td>
                <td className="text-right">
                  <GradeInput
                    label={`Avaliação de ${r.name}`}
                    value={r.draft.continuous}
                    disabled={!editable || resit}
                    onChange={(v) => set(r.studentId, { continuous: v })}
                    error={parse(r.draft.continuous) === "invalid" || (typeof parse(r.draft.continuous) === "number" && !isValidGrade(parse(r.draft.continuous) as number, rules))}
                  />
                </td>
                <td className="text-right">
                  <GradeInput
                    label={`Exame de ${r.name}`}
                    value={r.draft.examAbsent ? "" : r.draft.exam}
                    disabled={!editable || r.draft.examAbsent || r.excludedForAbsence || Boolean(r.examLocked)}
                    onChange={(v) => set(r.studentId, { exam: v })}
                    error={!r.draft.examAbsent && (parse(r.draft.exam) === "invalid" || (typeof parse(r.draft.exam) === "number" && !isValidGrade(parse(r.draft.exam) as number, rules)))}
                  />
                </td>
                <td className="text-center">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-rio)]"
                    checked={r.draft.examAbsent}
                    disabled={!editable || r.excludedForAbsence}
                    aria-label={`${r.name} faltou ao exame`}
                    onChange={(e) => set(r.studentId, { examAbsent: e.target.checked })}
                  />
                </td>
                <td className="text-right font-mono text-[16px] font-semibold tabular">
                  {r.outcome.final === null ? <span className="text-ink-3">—</span> : formatGrade(r.outcome.final)}
                </td>
                <td>
                  <GradeRuler value={r.outcome.final} passMark={rules.passMark} scaleMin={rules.scaleMin} scaleMax={rules.scaleMax} />
                </td>
                <td>
                  <ResultPill result={r.outcome.result} excludedForAbsence={r.excludedForAbsence} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editable && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-surface/95 px-5 py-4 backdrop-blur">
          {needsReason && (
            <label className="mb-3 block">
              <span className="mb-1.5 block text-[13px] font-semibold text-warn">
                Está a alterar notas já lançadas. Indique o motivo (fica no histórico da pauta).
              </span>
              <input
                className="field"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: correcção após revisão de prova"
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <p className="mr-auto text-[13px] text-ink-2" aria-live="polite">
              {result.error ? (
                <span className="font-semibold text-fail">{result.error}</span>
              ) : result.ok && dirty.length === 0 ? (
                <span className="font-semibold text-pass">{result.ok}</span>
              ) : invalid ? (
                <span className="font-semibold text-fail">As notas devem estar entre {scale} valores.</span>
              ) : dirty.length ? (
                `${dirty.length} ${dirty.length === 1 ? "alteração" : "alterações"} por guardar`
              ) : pendingCount ? (
                `${pendingCount} estudantes sem nota final`
              ) : (
                "Todas as notas lançadas."
              )}
            </p>
            <button
              className="btn btn-quiet"
              disabled={pending || dirty.length === 0 || invalid || (needsReason && !reason.trim())}
              onClick={save}
            >
              {pending && !confirming ? "A guardar…" : "Guardar notas"}
            </button>
            {confirming ? (
              <span className="flex items-center gap-2 rounded-xl bg-rio-soft px-3 py-1.5 text-[13px] text-rio">
                Depois de submeter, só a área académica pode devolver a pauta.
                <button className="btn btn-primary h-8 px-3" onClick={submit} disabled={pending}>
                  Confirmar
                </button>
                <button className="text-[13px] font-semibold text-ink-2" onClick={() => setConfirming(false)}>
                  Cancelar
                </button>
              </span>
            ) : (
              <button
                className="btn btn-primary"
                disabled={pending || dirty.length > 0 || pendingCount > 0}
                onClick={() => setConfirming(true)}
                title={pendingCount > 0 ? "Lance todas as notas antes de submeter" : undefined}
              >
                <Send className="size-4" /> Submeter pauta
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function GradeInput({
  value,
  onChange,
  disabled,
  error,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  error: boolean;
  label: string;
}) {
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      aria-invalid={error || undefined}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={`h-9 w-[72px] rounded-lg border bg-surface px-2 text-right font-mono text-[15px] tabular transition-colors focus:outline-none disabled:border-transparent disabled:bg-transparent ${
        error ? "border-fail bg-fail-soft" : "border-line-strong focus:border-rio focus:shadow-[0_0_0_3px_var(--color-rio-soft)]"
      }`}
    />
  );
}
