"use client";

import { useActionState, useEffect, useRef, startTransition, type ReactNode } from "react";
import type { FormState } from "@/lib/form-state";

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children?: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  variant?: "primary" | "quiet" | "danger";
  /** Clear the fields after a successful save (for "add" forms). */
  resetOnSuccess?: boolean;
  /** Ask before submitting. */
  confirm?: string;
  /** Field name → label, to name the fields in error messages. */
  fieldLabels?: Record<string, string>;
  className?: string;
  footerClassName?: string;
};

/**
 * A form posting to a server action. Unlike a plain `<form action>`, typed
 * values are kept when the server reports errors; errors are listed by field.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel,
  variant = "primary",
  resetOnSuccess = false,
  confirm: confirmText,
  fieldLabels = {},
  className = "",
  footerClassName = "",
}: Props) {
  const [state, dispatch, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok && resetOnSuccess) form.current?.reset();
  }, [state, resetOnSuccess]);

  const fieldErrors = Object.entries(state.fieldErrors ?? {});

  return (
    <form
      ref={form}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmText && !window.confirm(confirmText)) return;
        const data = new FormData(e.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      {children}
      <div className={`flex flex-wrap items-center gap-3 ${footerClassName}`}>
        <button className={`btn btn-${variant}`} disabled={pending}>
          {pending ? (pendingLabel ?? "A guardar…") : submitLabel}
        </button>
        {state.ok && !pending && (
          <p role="status" className="text-[13px] font-medium text-pass">
            {state.ok}
          </p>
        )}
      </div>
      {(state.error || fieldErrors.length > 0) && !pending && (
        <div role="alert" className="col-span-full mt-3 rounded-xl bg-fail-soft px-3 py-2 text-[13px] text-fail">
          {state.error && <p className="font-medium">{state.error}</p>}
          {fieldErrors.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {fieldErrors.map(([k, msg]) => (
                <li key={k}>
                  {fieldLabels[k] && <b>{fieldLabels[k]}: </b>}
                  {msg}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
