"use client";

import { useActionState, startTransition } from "react";
import { KeyRound, Printer } from "lucide-react";
import type { CodeState } from "@/app/actions/admin";
import { ActivationSlip } from "./activation-slip";
import { PrintButton } from "./print-button";

type SlipProps = Omit<Parameters<typeof ActivationSlip>[0], "code" | "expiresAt">;

/** Issues a one-time access code and shows it once, on a printable slip. */
export function CodeIssuer({
  action,
  label,
  confirmText,
  slip,
}: {
  action: (state: CodeState) => Promise<CodeState>;
  label: string;
  confirmText: string;
  slip: SlipProps;
}) {
  const [state, dispatch, pending] = useActionState<CodeState>(action, {});

  if (state.code && state.expiresAt) {
    return (
      <div className="print-focus">
        <ActivationSlip {...slip} code={state.code} expiresAt={state.expiresAt} reissue />
        <div className="no-print mt-3 flex flex-wrap items-center gap-3">
          <PrintButton className="btn btn-primary">
            <Printer size={16} /> Imprimir
          </PrintButton>
          <p className="text-[12px] text-ink-3">Os códigos anteriores deixaram de funcionar.</p>
        </div>
      </div>
    );
  }
  return (
    <div>
      {state.error && (
        <p role="alert" className="mb-2 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <button
        type="button"
        className="btn btn-quiet"
        disabled={pending}
        onClick={() => {
          if (window.confirm(confirmText)) startTransition(() => dispatch());
        }}
      >
        <KeyRound size={16} /> {pending ? "A gerar…" : label}
      </button>
    </div>
  );
}
