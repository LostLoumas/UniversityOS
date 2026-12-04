import { GradeRuler } from "@/components/grade-ruler";
import { GradeValue, ResultPill } from "@/components/ui";
import type { Epoch, GradingRules, GradeResult } from "@/lib/grading";

export type GradeRow = {
  key: string;
  discipline: string;
  code?: string;
  continuous: number | null;
  exam: number | null;
  examAbsent?: boolean;
  final: number | null;
  result: GradeResult;
  excludedForAbsence?: boolean;
  note?: string;
  pending?: boolean; // pauta not yet published
};

/**
 * Disciplina | Avaliação | Exame | Nota final | Estado
 * A table from md up, stacked cards below.
 */
export function GradesTable({ rows, rules }: { rows: GradeRow[]; rules: GradingRules }) {
  return (
    <>
      <div className="hidden md:block">
        <table className="table-academic">
          <thead>
            <tr>
              <th>Disciplina</th>
              <th className="text-right">Avaliação</th>
              <th className="text-right">Exame</th>
              <th className="text-right">Nota final</th>
              <th className="hidden w-[140px] lg:table-cell" aria-label="Régua de notas" />
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <p className="font-medium text-ink">{r.discipline}</p>
                  {r.code && <p className="font-mono text-[12px] text-ink-3">{r.code}</p>}
                </td>
                {r.pending ? (
                  <td colSpan={5} className="text-right text-[13px] text-ink-3">
                    A aguardar publicação da pauta
                  </td>
                ) : (
                  <>
                    <td className="text-right">
                      <GradeValue value={r.continuous} />
                    </td>
                    <td className="text-right">
                      {r.examAbsent ? <span className="text-[13px] text-ink-3">Faltou</span> : <GradeValue value={r.exam} />}
                    </td>
                    <td className="text-right">
                      <GradeValue value={r.final} className="text-[17px] font-semibold" />
                    </td>
                    <td className="hidden lg:table-cell">
                      <GradeRuler
                        className="w-[116px]"
                        value={r.final}
                        passMark={rules.passMark}
                        scaleMin={rules.scaleMin}
                        scaleMax={rules.scaleMax}
                      />
                    </td>
                    <td>
                      <ResultPill result={r.result} excludedForAbsence={r.excludedForAbsence} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-line md:hidden">
        {rows.map((r) => (
          <li key={r.key} className="px-4 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-ink">{r.discipline}</p>
                {r.code && <p className="font-mono text-[12px] text-ink-3">{r.code}</p>}
              </div>
              {r.pending ? null : (
                <GradeValue value={r.final} className="font-display text-[30px] leading-none font-normal" />
              )}
            </div>
            {r.pending ? (
              <p className="mt-2 text-[13px] text-ink-3">A aguardar publicação da pauta</p>
            ) : (
              <>
                <GradeRuler
                  value={r.final}
                  passMark={rules.passMark}
                  scaleMin={rules.scaleMin}
                  scaleMax={rules.scaleMax}
                  className="mt-3"
                />
                <div className="mt-3 flex items-center justify-between text-[13px] text-ink-2">
                  <span className="tabular">
                    Avaliação <b className="font-mono font-medium text-ink">{r.continuous ?? "—"}</b>
                    <span className="mx-2 text-line-strong">·</span>
                    Exame{" "}
                    <b className="font-mono font-medium text-ink">{r.examAbsent ? "F" : (r.exam ?? "—")}</b>
                  </span>
                  <ResultPill result={r.result} excludedForAbsence={r.excludedForAbsence} />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** `frozen`: the pauta was validated, and keeps the rules in force then. `epoch`: a resit says how its final is worked out. */
export function RulesNote({
  rules,
  frozen = false,
  epoch = "normal",
  name,
}: {
  rules: GradingRules;
  frozen?: boolean;
  epoch?: Epoch;
  /** The regulation's name, when the pauta follows one of a course or disciplina. */
  name?: string;
}) {
  const weighted = `${rules.continuousWeight}% avaliação contínua + ${rules.examWeight}% exame`;
  const parts = [
    epoch === "normal"
      ? `Nota final = ${weighted}`
      : rules.resitRule === "ponderada"
        ? `Nota final = ${weighted} (o exame da ${epoch === "recurso" ? "época de recurso" : "época especial"})`
        : `Nota final = nota do exame da ${epoch === "recurso" ? "época de recurso" : "época especial"}`,
    `aprovação com ${rules.passMark} valores ou mais`,
  ];
  if (epoch === "normal" && rules.exemptionMin !== null) parts.push(`dispensa de exame com ${rules.exemptionMin} na avaliação`);
  if (epoch === "normal" && rules.examAdmissionMin !== null) parts.push(`admissão a exame com ${rules.examAdmissionMin} ou mais`);
  return (
    <p className="mt-4 px-1 text-[12px] text-ink-3">
      {parts.join(" · ")}.{" "}
      {frozen
        ? "Regras do regulamento de avaliação em vigor quando a pauta foi validada; alterações posteriores ao regulamento não a mudam."
        : name
          ? `Regras do regulamento de avaliação "${name}".`
          : "Regras definidas pelo regulamento de avaliação da universidade."}
    </p>
  );
}
