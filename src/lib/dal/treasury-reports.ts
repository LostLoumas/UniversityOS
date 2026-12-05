import "server-only";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Viewer } from "@/lib/auth";
import { todayInLuanda } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { FinanceError } from "./finance";
import { courseInScope } from "./scope";

/**
 * Tesouraria reports for one academic year (and optionally one course),
 * within the viewer's âmbito. Everything is counted on that year's charges:
 *
 * - per month of the due date: what was charged, how much of it is paid,
 *   what is still owed (and of that, past its due date), late fees, and
 *   charges cancelled;
 * - per month of payment: the money received for those charges (valid
 *   payments only; reversed ones don't count);
 * - per course and per kind of charge, the same totals.
 *
 * "Paid" is what valid payments cover of each charge, never more than the
 * charge itself, so the figures always add up: charged = paid + owed.
 */

export type ReportLine = {
  chargedCents: number;
  paidCents: number;
  owedCents: number;
  overdueCents: number;
  finesCents: number;
  cancelledCents: number;
  charges: number;
};

export type MonthLine = ReportLine & { month: string; receivedCents: number; payments: number };
export type CourseLine = ReportLine & { courseId: string; course: string; students: number };
export type KindLine = ReportLine & { kind: (typeof s.invoiceKind.enumValues)[number] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function treasuryReport(viewer: Viewer, opts: { academicYearId?: string | null; courseId?: string | null } = {}, now = new Date()) {
  if (!can(viewer, "tesouraria.relatorios")) throw new FinanceError("Não tem permissão para ver os relatórios da Tesouraria.");
  const db = await getDb();
  const today = todayInLuanda(now);

  const [years, courses] = await Promise.all([
    db
      .select({ id: s.academicYears.id, label: s.academicYears.label, isCurrent: s.academicYears.isCurrent })
      .from(s.academicYears)
      .where(eq(s.academicYears.tenantId, viewer.tenantId))
      .orderBy(desc(s.academicYears.startsOn)),
    db
      .select({ id: s.courses.id, name: s.courses.name })
      .from(s.courses)
      .where(and(eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)))
      .orderBy(asc(s.courses.name)),
  ]);
  const year =
    years.find((y) => opts.academicYearId && UUID.test(opts.academicYearId) && y.id === opts.academicYearId) ??
    years.find((y) => y.isCurrent) ??
    years[0] ??
    null;
  const course = courses.find((c) => c.id === opts.courseId) ?? null;
  const empty = { today, years, courses, year, course, months: [] as MonthLine[], byCourse: [] as CourseLine[], byKind: [] as KindLine[], total: null as (ReportLine & { receivedCents: number; students: number }) | null };
  if (!year || courses.length === 0) return empty;

  // What valid payments cover of each charge.
  const paidSq = db
    .select({ invoiceId: s.payments.invoiceId, paid: sql<number>`sum(${s.payments.amountCents})`.as("paid") })
    .from(s.payments)
    .where(and(eq(s.payments.tenantId, viewer.tenantId), eq(s.payments.status, "valida")))
    .groupBy(s.payments.invoiceId)
    .as("paid_sq");
  const paid = sql`least(coalesce(${paidSq.paid}, 0), ${s.invoices.amountCents})`;
  const live = sql`${s.invoices.status} <> 'anulada'`;
  const n = (e: SQL) => sql<number>`coalesce(${e}, 0)::bigint`.mapWith(Number);
  const totals = {
    chargedCents: n(sql`sum(${s.invoices.amountCents}) filter (where ${live})`),
    paidCents: n(sql`sum(${paid}) filter (where ${live})`),
    overdueCents: n(sql`sum(${s.invoices.amountCents} - ${paid}) filter (where ${live} and ${s.invoices.dueDate} < ${today})`),
    finesCents: n(sql`sum(${s.invoices.amountCents}) filter (where ${live} and ${s.invoices.kind} = 'multa')`),
    cancelledCents: n(sql`sum(${s.invoices.amountCents}) filter (where ${s.invoices.status} = 'anulada')`),
    charges: sql<number>`(count(*) filter (where ${live}))::int`,
  };
  const where = and(
    eq(s.invoices.tenantId, viewer.tenantId),
    eq(s.invoices.academicYearId, year.id),
    courseInScope(viewer, s.students.courseId),
    course ? eq(s.students.courseId, course.id) : undefined,
  );
  const month = sql<string>`to_char(${s.invoices.dueDate}, 'YYYY-MM')`;
  const paidMonth = sql<string>`to_char(${s.payments.paidAt} at time zone 'Africa/Luanda', 'YYYY-MM')`;
  const [dueRows, receivedRows, courseRows, kindRows, [all]] = await Promise.all([
    db
      .select({ month, ...totals })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .where(where)
      .groupBy(month),
    db
      .select({ month: paidMonth, receivedCents: n(sql`sum(${s.payments.amountCents})`), payments: sql<number>`count(*)::int` })
      .from(s.payments)
      .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .where(and(where, eq(s.payments.status, "valida")))
      .groupBy(paidMonth),
    db
      .select({ courseId: s.students.courseId, students: sql<number>`count(distinct ${s.students.id})::int`, ...totals })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .where(where)
      .groupBy(s.students.courseId),
    db
      .select({ kind: s.invoices.kind, ...totals })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .where(where)
      .groupBy(s.invoices.kind),
    db
      .select({ students: sql<number>`count(distinct ${s.students.id}) filter (where ${live})::int`, ...totals })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .where(where),
  ]);

  const owed = <T extends Omit<ReportLine, "owedCents">>(r: T): T & { owedCents: number } => ({ ...r, owedCents: r.chargedCents - r.paidCents });
  const zero = { chargedCents: 0, paidCents: 0, overdueCents: 0, finesCents: 0, cancelledCents: 0, charges: 0 };
  const received = new Map(receivedRows.map((r) => [r.month, r]));
  const due = new Map(dueRows.map((r) => [r.month, r]));
  const months = [...new Set([...due.keys(), ...received.keys()])]
    .sort()
    .map((m) => owed({ month: m, ...(due.get(m) ?? zero), receivedCents: received.get(m)?.receivedCents ?? 0, payments: received.get(m)?.payments ?? 0 }));
  const names = new Map(courses.map((c) => [c.id, c.name]));
  const byCourse = courseRows
    .map((r) => owed({ ...r, course: names.get(r.courseId) ?? "—" }))
    .sort((a, b) => a.course.localeCompare(b.course, "pt"));
  const byKind = kindRows.map(owed).sort((a, b) => b.chargedCents - a.chargedCents);
  const total = owed({ ...all, receivedCents: receivedRows.reduce((t, r) => t + r.receivedCents, 0) });
  return { ...empty, months, byCourse, byKind, total };
}
