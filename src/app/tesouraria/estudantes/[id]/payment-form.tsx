"use client";

import { useActionState, useState } from "react";
import { recordPaymentAction } from "@/app/actions/finance";
import { FormField } from "@/components/form-field";
import type { FormState } from "@/lib/form-state";
import { kzInput, needsReference } from "@/lib/finance";
import { formatIban, type BankAccount } from "@/lib/bank";
import { formatDate, formatKz, PAYMENT_METHOD_LABEL } from "@/lib/locale";

export type OpenCharge = {
  id: string;
  description: string;
  reference: string;
  dueDate: string;
  outstanding: number;
  overdue: boolean;
  /** Taken only in full: the amount is what is still owed, and can't be changed. */
  wholeOnly: boolean;
};

const METHODS = Object.entries(PAYMENT_METHOD_LABEL) as [keyof typeof PAYMENT_METHOD_LABEL, string][];

/** Money that goes into one of the university's accounts, whose proof shows the account. */
const INTO_ACCOUNT = new Set(["transferencia", "deposito", "multicaixa_express"]);

/**
 * One payment for one charge. The amount starts at what is still owed on the
 * chosen charge; a smaller amount is a partial payment, unless that kind of
 * charge is taken only in full (Definições), when the amount is fixed.
 */
export function PaymentForm({
  studentId,
  charges,
  requestKey,
  today,
  accounts,
}: {
  studentId: string;
  charges: OpenCharge[];
  requestKey: string;
  today: string;
  accounts: BankAccount[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(recordPaymentAction, {});
  const first = charges.find((c) => c.overdue) ?? charges[0];
  const [invoiceId, setInvoiceId] = useState(first.id);
  const [amount, setAmount] = useState(kzInput(first.outstanding));
  const [method, setMethod] = useState<string>("numerario");
  const chosen = charges.find((c) => c.id === invoiceId) ?? first;

  return (
    <form action={action} className="grid gap-5 px-5 pb-5">
      <input type="hidden" name="studentId" value={studentId} />
      <input type="hidden" name="requestKey" value={requestKey} />

      <fieldset>
        <legend className="mb-2 text-[13px] font-semibold text-ink-2">Cobrança</legend>
        <div className="grid gap-2">
          {charges.map((c) => (
            <label
              key={c.id}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition-colors ${
                c.id === invoiceId ? "border-rio bg-rio-soft/50" : "border-line hover:border-rio/40"
              }`}
            >
              <input
                type="radio"
                name="invoiceId"
                value={c.id}
                checked={c.id === invoiceId}
                onChange={() => {
                  setInvoiceId(c.id);
                  setAmount(kzInput(c.outstanding));
                }}
                className="accent-[var(--color-rio)]"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium">{c.description}</span>
                <span className="block text-[12px] text-ink-3">
                  <span className="font-mono">{c.reference}</span> · prazo {formatDate(c.dueDate)}
                  {c.overdue && <span className="font-semibold text-fail"> · em atraso</span>}
                </span>
              </span>
              <span className="text-[14px] font-semibold tabular">{formatKz(c.outstanding)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Valor recebido (Kz)"
          hint={
            chosen.wholeOnly
              ? `Só se paga por inteiro: ${formatKz(chosen.outstanding)}.`
              : `Falta pagar ${formatKz(chosen.outstanding)}. Um valor menor fica como pagamento parcial.`
          }
        >
          <input
            name="amount"
            inputMode="decimal"
            required
            value={chosen.wholeOnly ? kzInput(chosen.outstanding) : amount}
            onChange={(e) => setAmount(e.target.value)}
            readOnly={chosen.wholeOnly}
            className={`field tabular ${chosen.wholeOnly ? "bg-sunken text-ink-2" : ""}`}
            autoComplete="off"
          />
        </FormField>
        <FormField label="Meio de pagamento">
          <select name="method" value={method} onChange={(e) => setMethod(e.target.value)} className="field">
            {METHODS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="Referência da transacção"
          required={needsReference(method)}
          hint={needsReference(method) ? "Consta do talão, do comprovativo ou do extracto." : "Para numerário não é precisa."}
        >
          <input
            name="transactionRef"
            required={needsReference(method)}
            maxLength={64}
            className="field font-mono uppercase"
            autoComplete="off"
          />
        </FormField>
        <FormField label="Data do pagamento" hint="Hoje, ou o dia em que o dinheiro entrou na conta.">
          <input name="paidOn" type="date" defaultValue={today} max={today} required className="field" />
        </FormField>
      </div>

      {INTO_ACCOUNT.has(method) && accounts.length > 0 && (
        <div className="rounded-xl border border-line bg-sunken/60 px-4 py-3 text-[13px]">
          <p className="font-semibold text-ink-2">Confira no comprovativo que o dinheiro entrou numa conta da universidade</p>
          <ul className="mt-1.5 grid gap-1" aria-label="Contas da universidade">
            {accounts.map((a) => (
              <li key={a.iban} className="flex flex-wrap gap-x-3">
                <span className="font-mono tabular text-ink">{formatIban(a.iban)}</span>
                <span className="text-ink-3">{a.bank}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {state.error && !pending && (
        <p role="alert" className="rounded-xl bg-fail-soft px-3 py-2 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <div>
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "A registar…" : "Registar pagamento e emitir recibo"}
        </button>
      </div>
    </form>
  );
}
