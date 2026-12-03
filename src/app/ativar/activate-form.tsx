"use client";

import Link from "next/link";
import { useActionState } from "react";
import { activateAccountAction, type ActivateState } from "@/app/actions/registration";
import { FormField } from "@/components/form-field";
import { MIN_PASSWORD_LENGTH } from "@/lib/registration";

export function ActivateForm() {
  const [state, action, pending] = useActionState<ActivateState, FormData>(activateAccountAction, {});

  return (
    <form action={action} className="mt-8 space-y-4">
      <FormField label="N.º de estudante" hint="Está no comprovativo. Também pode usar o email institucional.">
        <input
          name="identifier"
          className="field font-mono"
          autoComplete="username"
          defaultValue={state.identifier}
          required
        />
      </FormField>
      <FormField label="N.º do BI">
        <input
          name="biNumber"
          className="field font-mono uppercase"
          autoComplete="off"
          defaultValue={state.biNumber}
          required
        />
      </FormField>
      <FormField label="Código de activação" hint="8 letras e números, como ABCD-2345.">
        <input
          name="code"
          className="field font-mono tracking-[0.2em] uppercase"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={9}
          placeholder="XXXX-XXXX"
          required
        />
      </FormField>
      <div className="border-t border-line pt-4">
        <FormField label="Nova palavra-passe" hint={`Pelo menos ${MIN_PASSWORD_LENGTH} caracteres. Não use o BI nem o n.º de estudante.`}>
          <input name="password" type="password" className="field" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required />
        </FormField>
      </div>
      <FormField label="Confirmar palavra-passe">
        <input name="passwordConfirm" type="password" className="field" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required />
      </FormField>
      {state.error && (
        <p role="alert" className="rounded-xl bg-fail-soft px-3 py-2 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "A activar…" : "Activar conta e entrar"}
      </button>
      <p className="text-center text-[13px] text-ink-3">
        Já activou? <Link href="/entrar" className="font-semibold text-rio">Entrar</Link>
      </p>
    </form>
  );
}
