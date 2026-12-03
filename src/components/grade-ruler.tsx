/**
 * Régua de notas — a grade drawn on the university's own scale (0–20 by
 * default), with the pass mark as a fixed tick. The one visual signature of
 * the portal: every grade is read against the rule that decides it.
 */
type Props = {
  value: number | null;
  passMark: number;
  scaleMin?: number;
  scaleMax?: number;
  size?: "sm" | "lg";
  className?: string;
};

export function GradeRuler({ value, passMark, scaleMin = 0, scaleMax = 20, size = "sm", className = "" }: Props) {
  const pct = (v: number) => ((v - scaleMin) / (scaleMax - scaleMin)) * 100;
  const passing = value !== null && value >= passMark;
  const color = value === null ? "var(--color-line-strong)" : passing ? "var(--color-pass)" : "var(--color-fail)";
  const lg = size === "lg";

  return (
    <div
      className={`relative ${lg ? "pt-1 pb-6" : "py-1"} ${className}`}
      role="img"
      aria-label={
        value === null
          ? "Sem nota"
          : `Nota ${value} em ${scaleMax}; mínimo de aprovação ${passMark}`
      }
    >
      <div className={`relative w-full rounded-full bg-sunken ${lg ? "h-2" : "h-1"}`}>
        {value !== null && (
          <div
            className="ruler-fill absolute inset-y-0 left-0 rounded-full"
            style={{ width: `${pct(value)}%`, background: color }}
          />
        )}
        {/* pass-mark tick */}
        <div
          className={`absolute -translate-x-1/2 bg-ink-2 ${lg ? "-top-1.5 h-5 w-[2px]" : "-top-1 h-3 w-px"}`}
          style={{ left: `${pct(passMark)}%` }}
        />
        {value !== null && (
          <div
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${lg ? "size-4" : "size-2.5"}`}
            style={{ left: `${pct(value)}%`, background: color, boxShadow: "0 1px 3px rgb(0 0 0 / .2)" }}
          />
        )}
      </div>
      {lg && (
        <div className="absolute inset-x-0 bottom-0 font-mono text-[10px] text-ink-3">
          <span className="absolute left-0">{scaleMin}</span>
          <span className="absolute -translate-x-1/2 text-ink-2" style={{ left: `${pct(passMark)}%` }}>
            {passMark} · aprovação
          </span>
          <span className="absolute right-0">{scaleMax}</span>
        </div>
      )}
    </div>
  );
}
