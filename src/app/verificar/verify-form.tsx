"use client";

import { useActionState } from "react";
import { verifyCodeAction, type VerifyState } from "@/app/actions/verification";

export function VerifyForm({ defaultCode = "", autoFocus = false }: { defaultCode?: string; autoFocus?: boolean }) {
  const [state, action, pending] = useActionState<VerifyState, FormData>(verifyCodeAction, {});

  return (
    <form action={action} className="space-y-2">
      <label htmlFor="code" className="text-[13px] font-semibold text-ink-2">
        Código de verificação
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="code"
          name="code"
          className="field font-mono sm:flex-1 tracking-[0.12em] uppercase"
          placeholder="XXXX-XXXX-XXXX-XXXX"
          defaultValue={state.code ?? defaultCode}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={24}
          autoFocus={autoFocus}
          aria-describedby={state.error ? "code-error" : "code-hint"}
          aria-invalid={state.error ? true : undefined}
          required
        />
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "A verificar…" : "Verificar"}
        </button>
      </div>
      {state.error ? (
        <p id="code-error" role="alert" className="text-[13px] text-fail">
          {state.error}
        </p>
      ) : (
        <p id="code-hint" className="text-[12px] text-ink-3">
          Está no canto inferior direito do recibo ou do documento, por baixo de «Código de verificação».
        </p>
      )}
    </form>
  );
}
