"use client";

import { useActionState, useState } from "react";
import { saveFeePlanAction, type FeePlanState } from "@/app/actions/registration";
import { FormField } from "@/components/form-field";
import { formatKz } from "@/lib/locale";

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export type PlanValues = {
  enrollmentFeeCents: number;
  monthlyFeeCents: number;
  firstMonth: string;
  instalments: number;
  dueDay: number;
  recursoFeeCents: number | null;
  especialFeeCents: number | null;
};

/** 4850000 → "48 500" (formatted by hand so server and browser render the same). */
const kzInput = (cents: number) => {
  const [int, dec] = (cents / 100).toFixed(2).split(".");
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (dec === "00" ? "" : `,${dec}`);
};
const parseKz = (s: string) => Number(s.replace(/[\s .]/g, "").replace(",", "."));

export function FeePlanForm({
  courseId,
  plan,
  monthOptions,
  resitDefaults,
}: {
  courseId: string;
  plan: PlanValues | null;
  monthOptions: string[];
  /** The university's resit fees, used when the course has none of its own. */
  resitDefaults: { recurso: number; especial: number };
}) {
  const [state, action, pending] = useActionState<FeePlanState, FormData>(saveFeePlanAction, {});
  const [v, setV] = useState({
    enrollmentFee: plan ? kzInput(plan.enrollmentFeeCents) : "",
    monthlyFee: plan ? kzInput(plan.monthlyFeeCents) : "",
    firstMonth: plan?.firstMonth ?? monthOptions[0],
    instalments: String(plan?.instalments ?? 10),
    dueDay: String(plan?.dueDay ?? 10),
    recursoFee: plan?.recursoFeeCents != null ? kzInput(plan.recursoFeeCents) : "",
    especialFee: plan?.especialFeeCents != null ? kzInput(plan.especialFeeCents) : "",
  });
  const general = (cents: number) => `Vazio = a da universidade (${cents ? formatKz(cents) : "sem taxa"}). 0 = sem taxa.`;
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((p) => ({ ...p, [k]: e.target.value }));
  const total = parseKz(v.enrollmentFee || "0") + parseKz(v.monthlyFee || "0") * Number(v.instalments);

  return (
    <form action={action} className="grid gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_120px_120px]">
      <input type="hidden" name="courseId" value={courseId} />
      <FormField label="Matrícula (Kz)">
        <input name="enrollmentFee" inputMode="decimal" className="field tabular" value={v.enrollmentFee} onChange={set("enrollmentFee")} />
      </FormField>
      <FormField label="Propina mensal (Kz)">
        <input name="monthlyFee" inputMode="decimal" className="field tabular" value={v.monthlyFee} onChange={set("monthlyFee")} />
      </FormField>
      <FormField label="Primeira propina">
        <select name="firstMonth" className="field" value={v.firstMonth} onChange={set("firstMonth")}>
          {monthOptions.map((m) => (
            <option key={m} value={m}>
              {MONTHS[Number(m.slice(5)) - 1]} {m.slice(0, 4)}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Prestações">
        <input name="instalments" inputMode="numeric" className="field tabular" value={v.instalments} onChange={set("instalments")} />
      </FormField>
      <FormField label="Vence ao dia">
        <input name="dueDay" inputMode="numeric" className="field tabular" value={v.dueDay} onChange={set("dueDay")} />
      </FormField>
      <FormField label="Taxa de recurso (Kz)" required={false} hint={general(resitDefaults.recurso)}>
        <input name="recursoFee" inputMode="decimal" className="field tabular" value={v.recursoFee} onChange={set("recursoFee")} placeholder={kzInput(resitDefaults.recurso)} />
      </FormField>
      <FormField label="Taxa da época especial (Kz)" required={false} hint={general(resitDefaults.especial)}>
        <input name="especialFee" inputMode="decimal" className="field tabular" value={v.especialFee} onChange={set("especialFee")} placeholder={kzInput(resitDefaults.especial)} />
      </FormField>
      <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-5">
        <p className="text-[13px] text-ink-3">
          Total anual por estudante:{" "}
          <b className="text-ink tabular">{Number.isFinite(total) ? formatKz(Math.round(total * 100)) : "—"}</b>
        </p>
        <div className="flex items-center gap-3">
          {state.error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {state.error}
            </p>
          )}
          {state.ok && <p className="text-[13px] font-medium text-pass">{state.ok}</p>}
          <button className="btn btn-quiet" disabled={pending}>
            {pending ? "A guardar…" : "Guardar plano"}
          </button>
        </div>
      </div>
    </form>
  );
}
