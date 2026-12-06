"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Pill, type Tone } from "@/components/ui";
import { renewBatchAction } from "@/app/actions/student-records";
import { ordinalYear, REGIME_LABEL } from "@/lib/locale";
import { SUGGESTION_LABEL, type Standing, type Suggestion } from "@/lib/progression";
import type { Regime } from "@/lib/registration";

type Student = {
  studentId: string;
  number: string;
  name: string;
  yearOfStudy: number;
  regime: Regime;
  standing: Standing;
  suggestion: Suggestion;
  suggestedTurmaId: string | null;
};
type Group = { id: string; code: string; yearOfStudy: number; regime: Regime };
type Row = { on: boolean; year: number; turma: string };

const credits = (n: number) => `${n} ${n === 1 ? "crédito" : "créditos"}`;

const TONE: Record<Suggestion["kind"], Tone> = { transita: "pass", repete: "warn", conclui: "rio", rever: "neutral" };

/**
 * One row per student still to renew, ticked when the suggestion is clear
 * (moves up or repeats); "a confirmar" and "pode concluir" are left for the
 * Secretaria to decide. Changing a row's year picks a turma of that year.
 */
export function RenewBatch({
  students,
  groups,
  durationYears,
  academicYear,
  hasFeePlan,
  showCredits = false,
}: {
  students: Student[];
  /** The university's rule counts credits: each count says how many. */
  showCredits?: boolean;
  groups: Group[];
  durationYears: number;
  academicYear: string;
  hasFeePlan: boolean;
}) {
  const [rows, setRows] = useState<Record<string, Partial<Row>>>({});
  const years = Array.from({ length: durationYears }, (_, i) => i + 1);

  const turmaFor = (st: Student, year: number) =>
    year === st.suggestion.year && st.suggestedTurmaId
      ? st.suggestedTurmaId
      : (groups.find((g) => g.yearOfStudy === year && g.regime === st.regime) ?? groups.find((g) => g.yearOfStudy === year))?.id ?? "";
  const rowOf = (st: Student): Row => {
    const r = rows[st.studentId] ?? {};
    const year = r.year ?? st.suggestion.year;
    return {
      on: r.on ?? (st.suggestion.kind === "transita" || st.suggestion.kind === "repete"),
      year,
      turma: r.turma ?? (r.year !== undefined ? turmaFor(st, year) : (st.suggestedTurmaId ?? turmaFor(st, year))),
    };
  };
  const set = (id: string, patch: Partial<Row>) => setRows((p) => ({ ...p, [id]: { ...p[id], ...patch } }));

  const chosen = students.filter((st) => rowOf(st).on).length;
  const allOn = chosen === students.length;
  const label = chosen === 1 ? "1 matrícula" : `${chosen} matrículas`;

  return (
    <ActionForm
      action={renewBatchAction}
      submitLabel={`Renovar ${label}`}
      pendingLabel="A renovar…"
      confirm={`Renovar ${label} para ${academicYear}? Cada estudante é avisado.`}
      className="grid gap-4 pb-5 [&>[role=alert]]:mx-5"
      footerClassName="px-5"
    >
      <div className="overflow-x-auto">
        <table className="table-academic min-w-[880px]">
          <thead>
            <tr>
              <th className="w-10">
                <input
                  type="checkbox"
                  aria-label="Escolher todos"
                  checked={allOn}
                  onChange={() => setRows((p) => Object.fromEntries(students.map((st) => [st.studentId, { ...p[st.studentId], on: !allOn }])))}
                  className="size-4 accent-rio"
                />
              </th>
              <th>Estudante</th>
              <th>Situação</th>
              <th>Sugestão</th>
              <th className="w-36">Ano em {academicYear}</th>
              <th className="w-44">Turma</th>
            </tr>
          </thead>
          <tbody>
            {students.map((st) => {
              const r = rowOf(st);
              const options = groups.filter((g) => g.yearOfStudy === r.year);
              return (
                <tr key={st.studentId} className={r.on ? "" : "opacity-70"}>
                  <td>
                    <input
                      type="checkbox"
                      name="estudante"
                      value={st.studentId}
                      checked={r.on}
                      onChange={(e) => set(st.studentId, { on: e.target.checked })}
                      aria-label={`Renovar ${st.name}`}
                      className="size-4 accent-rio"
                    />
                  </td>
                  <td>
                    <span className="font-medium whitespace-nowrap">{st.name}</span>
                    <span className="block font-mono text-[12px] text-ink-3">
                      {st.number} · {ordinalYear(st.yearOfStudy)}
                      {st.regime !== "regular" && ` · ${REGIME_LABEL[st.regime]}`}
                    </span>
                  </td>
                  <td className="text-[13px] whitespace-nowrap tabular">
                    <span className={st.standing.owed ? "font-semibold text-fail" : "text-ink-2"}>
                      {st.standing.owed} em atraso{showCredits && st.standing.owed > 0 && ` · ${credits(st.standing.owedCredits)}`}
                    </span>
                    {st.standing.unpublished > 0 && (
                      <span className="block text-ink-3">
                        {st.standing.unpublished} sem nota publicada{showCredits && ` · ${credits(st.standing.unpublishedCredits)}`}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[260px]">
                    <Pill t={TONE[st.suggestion.kind]}>{SUGGESTION_LABEL[st.suggestion.kind]}</Pill>
                    <span className="mt-1 block text-[12px] text-ink-3">{st.suggestion.reason}</span>
                  </td>
                  <td>
                    <select
                      name={`ano:${st.studentId}`}
                      value={r.year}
                      onChange={(e) => {
                        const year = Number(e.target.value);
                        set(st.studentId, { year, turma: turmaFor(st, year) });
                      }}
                      aria-label={`Ano de ${st.name}`}
                      className="field"
                    >
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {ordinalYear(y)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      name={`turma:${st.studentId}`}
                      value={r.turma}
                      onChange={(e) => set(st.studentId, { turma: e.target.value })}
                      aria-label={`Turma de ${st.name}`}
                      className="field"
                    >
                      <option value="">Por atribuir</option>
                      {options.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.code}
                          {g.regime !== "regular" ? ` · ${REGIME_LABEL[g.regime]}` : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label className="flex items-start gap-2 px-5 text-[13px]">
        <input type="checkbox" name="facturas" defaultChecked={hasFeePlan} disabled={!hasFeePlan} className="mt-0.5 size-4 accent-rio" />
        <span>
          Lançar a matrícula e as propinas de {academicYear}
          {!hasFeePlan && <span className="block text-ink-3">O curso ainda não tem plano de propinas para este ano: defina-o em Propinas antes de renovar, se as propinas devem ser lançadas.</span>}
        </span>
      </label>
    </ActionForm>
  );
}
