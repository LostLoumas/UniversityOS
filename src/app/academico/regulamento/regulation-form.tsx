"use client";

import { useActionState, useMemo, useState } from "react";
import { saveRegulationAction, type RegulationState } from "@/app/actions/regulation";
import { computeOutcome, type GradingRules } from "@/lib/grading";
import { GradeRuler } from "@/components/grade-ruler";
import { ResultPill } from "@/components/ui";

const n = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

export function RegulationForm({ schemeId, name, rules }: { schemeId: string; name: string; rules: GradingRules }) {
  const [state, action, pending] = useActionState<RegulationState, FormData>(saveRegulationAction, {});
  const [v, setV] = useState({
    name,
    scaleMin: String(rules.scaleMin),
    scaleMax: String(rules.scaleMax),
    passMark: String(rules.passMark),
    continuousWeight: String(rules.continuousWeight),
    examAdmissionMin: rules.examAdmissionMin === null ? "" : String(rules.examAdmissionMin),
    exemptionMin: rules.exemptionMin === null ? "" : String(rules.exemptionMin),
    examMin: rules.examMin === null ? "" : String(rules.examMin),
    rounding: rules.rounding,
    decimals: String(rules.decimals),
    resitRule: rules.resitRule ?? "exame",
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((p) => ({ ...p, [k]: e.target.value }));

  const preview: GradingRules | null = useMemo(() => {
    const cw = Number(v.continuousWeight);
    const r = {
      scaleMin: Number(v.scaleMin),
      scaleMax: Number(v.scaleMax),
      passMark: Number(v.passMark),
      continuousWeight: cw,
      examWeight: 100 - cw,
      examAdmissionMin: n(v.examAdmissionMin),
      exemptionMin: n(v.exemptionMin),
      examMin: n(v.examMin),
      rounding: v.rounding as GradingRules["rounding"],
      decimals: Number(v.decimals),
      resitRule: v.resitRule,
    };
    return Object.values(r).some((x) => typeof x === "number" && !Number.isFinite(x)) ? null : r;
  }, [v]);

  const samples: [string, number, number | null][] = [
    ["Matemática", 14, 15],
    ["Programação", 16, 13],
    ["Estatística", 9, 8],
    ["Física", 6, null],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <form action={action} className="card rise space-y-6 p-5 md:p-6">
        <input type="hidden" name="schemeId" value={schemeId} />
        <Field label="Nome do regulamento">
          <input name="name" className="field" value={v.name} onChange={set("name")} />
        </Field>

        <fieldset className="grid grid-cols-3 gap-4">
          <legend className="eyebrow mb-3">Escala</legend>
          <Field label="Mínimo">
            <input name="scaleMin" inputMode="decimal" className="field" value={v.scaleMin} onChange={set("scaleMin")} />
          </Field>
          <Field label="Máximo">
            <input name="scaleMax" inputMode="decimal" className="field" value={v.scaleMax} onChange={set("scaleMax")} />
          </Field>
          <Field label="Aprovação">
            <input name="passMark" inputMode="decimal" className="field" value={v.passMark} onChange={set("passMark")} />
          </Field>
        </fieldset>

        <fieldset>
          <legend className="eyebrow mb-3">Ponderação da nota final</legend>
          <input
            type="range"
            name="continuousWeight"
            min={0}
            max={100}
            step={5}
            value={v.continuousWeight}
            onChange={set("continuousWeight")}
            className="w-full accent-[var(--color-rio)]"
            aria-label="Peso da avaliação contínua"
          />
          <div className="mt-1 flex justify-between text-[14px] tabular">
            <span>
              Avaliação contínua <b>{v.continuousWeight}%</b>
            </span>
            <span>
              Exame <b>{100 - Number(v.continuousWeight)}%</b>
            </span>
          </div>
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="eyebrow mb-3">Regras de exame (deixe vazio se não se aplica)</legend>
          <Field label="Admissão a exame" hint="Nota mínima de avaliação">
            <input name="examAdmissionMin" inputMode="decimal" className="field" value={v.examAdmissionMin} onChange={set("examAdmissionMin")} />
          </Field>
          <Field label="Dispensa" hint="Avaliação que dispensa exame">
            <input name="exemptionMin" inputMode="decimal" className="field" value={v.exemptionMin} onChange={set("exemptionMin")} />
          </Field>
          <Field label="Mínimo no exame" hint="Abaixo disto reprova">
            <input name="examMin" inputMode="decimal" className="field" value={v.examMin} onChange={set("examMin")} />
          </Field>
        </fieldset>

        <fieldset className="grid grid-cols-2 gap-4">
          <legend className="eyebrow mb-3">Arredondamento</legend>
          <Field label="Método">
            <select name="rounding" className="field" value={v.rounding} onChange={set("rounding")}>
              <option value="half_up">Às unidades, 0,5 sobe</option>
              <option value="floor">Truncar</option>
              <option value="none">Sem arredondamento</option>
            </select>
          </Field>
          <Field label="Casas decimais">
            <select name="decimals" className="field" value={v.decimals} onChange={set("decimals")}>
              <option value="0">0</option>
              <option value="1">1</option>
              <option value="2">2</option>
            </select>
          </Field>
        </fieldset>

        <fieldset>
          <legend className="eyebrow mb-3">Época de recurso e época especial</legend>
          <Field label="Nota final" hint="A avaliação contínua é sempre a da época normal.">
            <select name="resitRule" className="field" value={v.resitRule} onChange={set("resitRule")}>
              <option value="exame">A nota do exame de recurso</option>
              <option value="ponderada">A mesma ponderação, com o exame de recurso</option>
            </select>
          </Field>
        </fieldset>

        {state.errors && (
          <ul role="alert" className="rounded-xl bg-fail-soft px-4 py-3 text-[13px] font-medium text-fail">
            {state.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {state.ok && <p className="rounded-xl bg-pass-soft px-4 py-3 text-[13px] font-medium text-pass">{state.ok}</p>}
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "A guardar…" : "Guardar regulamento"}
        </button>
      </form>

      <aside className="card rise self-start p-5">
        <p className="eyebrow">Pré-visualização</p>
        <p className="mt-1 mb-4 text-[13px] text-ink-3">Como ficariam estas notas com as regras acima.</p>
        {preview ? (
          <ul className="space-y-4">
            {samples.map(([label, c, e]) => {
              const o = computeOutcome({ continuous: c, exam: e }, preview);
              return (
                <li key={label}>
                  <div className="flex items-center justify-between text-[14px]">
                    <span>
                      {label}{" "}
                      <span className="font-mono text-[12px] text-ink-3">
                        {c} / {e ?? "—"}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <b className="font-mono">{o.final ?? "—"}</b>
                      <ResultPill result={o.result} />
                    </span>
                  </div>
                  <GradeRuler value={o.final} passMark={preview.passMark} scaleMin={preview.scaleMin} scaleMax={preview.scaleMax} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[13px] text-ink-3">Complete os valores para ver a pré-visualização.</p>
        )}
      </aside>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-ink-3">{hint}</span>}
    </label>
  );
}
