import Link from "next/link";
import type { ReactNode } from "react";
import { resultLabel, type GradeResult } from "@/lib/grading";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="rise mb-6 flex flex-wrap items-end justify-between gap-4 md:mb-8">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1 className="font-display text-[30px] leading-[1.1] font-medium tracking-[-0.01em] text-ink md:text-[38px]">
          {title}
        </h1>
        {description && <p className="mt-2 max-w-2xl text-[15px] text-ink-2">{description}</p>}
      </div>
      {actions && <div className="no-print flex shrink-0 gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`card rise ${className}`}>
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  action,
  subtitle,
}: {
  title: ReactNode;
  action?: ReactNode;
  subtitle?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[13px] text-ink-3">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-[13px] font-semibold text-rio hover:text-rio-deep">
      {children}
    </Link>
  );
}

const tone = {
  pass: "bg-pass-soft text-pass",
  fail: "bg-fail-soft text-fail",
  warn: "bg-warn-soft text-warn",
  rio: "bg-rio-soft text-rio",
  neutral: "bg-sunken text-ink-2",
} as const;
export type Tone = keyof typeof tone;

export function Pill({ children, t = "neutral" }: { children: ReactNode; t?: Tone }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap ${tone[t]}`}
    >
      {children}
    </span>
  );
}

export const RESULT_TONE: Record<GradeResult, Tone> = {
  aprovado: "pass",
  dispensado: "pass",
  reprovado: "fail",
  excluido: "fail",
  faltou: "fail",
  pendente: "neutral",
};

export function ResultPill({ result, excludedForAbsence = false }: { result: GradeResult; excludedForAbsence?: boolean }) {
  return <Pill t={RESULT_TONE[result]}>{resultLabel(result, excludedForAbsence)}</Pill>;
}

export function GradeValue({ value, className = "" }: { value: number | null; className?: string }) {
  return (
    <span className={`tabular font-mono ${value === null ? "text-ink-3" : "text-ink"} ${className}`}>
      {value === null ? "—" : formatGrade(value)}
    </span>
  );
}

export function formatGrade(v: number) {
  return Number.isInteger(v) ? String(v) : v.toLocaleString("pt-AO", { maximumFractionDigits: 2 });
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="font-display text-[20px] text-ink">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-sm text-[14px] text-ink-2">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <p className="eyebrow">{label}</p>
      <p className="mt-1.5 text-[22px] font-semibold tracking-tight text-ink tabular">{value}</p>
      {hint && <p className="mt-0.5 text-[13px] text-ink-3">{hint}</p>}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="A carregar">
      <div className="skeleton mb-3 h-3 w-24" />
      <div className="skeleton mb-8 h-9 w-72 max-w-full" />
      <div className="grid gap-4 md:grid-cols-3">
        <div className="skeleton h-32" />
        <div className="skeleton h-32" />
        <div className="skeleton h-32" />
      </div>
      <div className="skeleton mt-4 h-64" />
    </div>
  );
}

/** A segmented control driven by links (works without JavaScript). */
export function Segmented({
  items,
  active,
}: {
  items: { href: string; label: string; key: string }[];
  active: string;
}) {
  return (
    <nav className="no-print mb-5 inline-flex rounded-xl bg-sunken p-1" aria-label="Vista">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          scroll={false}
          aria-current={i.key === active ? "page" : undefined}
          className={`rounded-[9px] px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
            i.key === active ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink-2 hover:text-ink"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * "Página 2 de 7 · Anterior · Seguinte" under a long list. `href(page)` keeps
 * the list's search and filter in the link.
 */
export function Pager({ page, total, perPage, href }: { page: number; total: number; perPage: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (pages <= 1) return null;
  const first = (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, total);
  return (
    <nav aria-label="Páginas" className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-[13px]">
      <span className="text-ink-3 tabular">
        {first}–{last} de {total} · página {page} de {pages}
      </span>
      <span className="flex gap-4">
        {page > 1 ? (
          <Link href={href(page - 1)} className="font-semibold text-rio">
            ← Anterior
          </Link>
        ) : (
          <span className="text-ink-3">← Anterior</span>
        )}
        {page < pages ? (
          <Link href={href(page + 1)} className="font-semibold text-rio">
            Seguinte →
          </Link>
        ) : (
          <span className="text-ink-3">Seguinte →</span>
        )}
      </span>
    </nav>
  );
}
