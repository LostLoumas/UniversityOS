"use client";

import { useActionState } from "react";
import { KeyRound, Printer } from "lucide-react";
import { reissueActivationAction, type ReissueState } from "@/app/actions/registration";
import { ActivationSlip, type SlipInstitution } from "@/components/activation-slip";
import { PrintButton } from "@/components/print-button";

type Student = Parameters<typeof ActivationSlip>[0]["student"];

export function ReissueCode({
  studentId,
  activated,
  student,
  institution,
  origin,
}: {
  studentId: string;
  activated: boolean;
  student: Student;
  institution: SlipInstitution;
  origin: string;
}) {
  const [state, action, pending] = useActionState<ReissueState, FormData>(reissueActivationAction, {});

  if (state.code && state.expiresAt) {
    return (
      <div className="print-focus">
        <ActivationSlip
          student={student}
          code={state.code}
          expiresAt={state.expiresAt}
          institution={institution}
          origin={origin}
          reissue
        />
        <div className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PrintButton className="btn btn-primary">
            <Printer size={16} /> Imprimir
          </PrintButton>
          <p className="text-[13px] text-ink-3">Os códigos anteriores deixaram de funcionar.</p>
        </div>
      </div>
    );
  }

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const msg = activated
          ? "Gerar um código para repor o acesso? O estudante vai escolher uma nova palavra-passe e as sessões abertas terminam."
          : "Gerar um novo código? O código anterior deixa de funcionar.";
        if (!confirm(msg)) e.preventDefault();
      }}
    >
      <input type="hidden" name="studentId" value={studentId} />
      {state.error && (
        <p role="alert" className="mb-3 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <button className="btn btn-quiet" disabled={pending}>
        <KeyRound size={16} /> {pending ? "A gerar…" : activated ? "Repor acesso" : "Gerar novo código"}
      </button>
    </form>
  );
}
