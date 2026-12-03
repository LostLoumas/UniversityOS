import type { ReactNode } from "react";

/** Label + control + hint or error. The error replaces the hint and is announced. */
export function FormField({
  label,
  hint,
  error,
  required,
  className = "",
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">
        {label}
        {required === false && <span className="ml-1 font-normal text-ink-3">(opcional)</span>}
      </span>
      {children}
      {error ? (
        <span role="alert" className="mt-1 block text-[12px] font-medium text-fail">
          {error}
        </span>
      ) : (
        hint && <span className="mt-1 block text-[12px] text-ink-3">{hint}</span>
      )}
    </label>
  );
}

/** A form section: title and explanation on the left, fields on the right. */
export function FormSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-5 border-b border-line px-5 py-6 last:border-b-0 md:grid-cols-[220px_1fr] md:gap-8 md:px-6">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 text-[13px] text-ink-3">{description}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}
