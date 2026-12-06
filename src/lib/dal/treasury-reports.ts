import "server-only";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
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
 * - per course, per turma and per kind of charge, the same totals. A
 *   student's turma that year is the one they are in, if it is of that
 *   year; else the one in which they took most disciplinas that year; else
 *   none ("Sem turma");
 * - the year against the one before it: as both stand today and, while the
 *   year is under way, the one before as it stood on the same date a year
 *   earlier (the charges issued by then, the payments, reversals and
 *   cancellations up to that day).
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
export type TurmaLine = ReportLine & { classGroupId: string | null; code: string | null; course: string | null; yearOfStudy: number | null; students: number };
export type YearTotals = ReportLine & { receivedCents: number; students: number };
/** The year against the one before: `atDate` is the day a year earlier when the year is under way (null otherwise). */
export type Comparison = {
  previous: { id: string; label: string };
  atDate: string | null;
  previousAtDate: YearTotals | null;
  previousNow: YearTotals;
};

type Year = { id: string; label: string; isCurrent: boolean; startsOn: string; endsOn: string };

/** The same day a year earlier (29 February → 28). */
export function aYearEarlier(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function treasuryReport(viewer: Viewer, opts: { academicYearId?: string | null; courseId?: string | null } = {}, now = new Date()) {
  if (!can(viewer, "tesouraria.relatorios")) throw new FinanceError("Não tem permissão para ver os relatórios da Tesouraria.");
  const db = await getDb();
  const today = todayInLuanda(now);

  const [years, courses] = await Promise.all([
    db
      .select({ id: s.academicYears.id, label: s.academicYears.label, isCurrent: s.academicYears.isCurrent, startsOn: s.academicYears.startsOn, endsOn: s.academicYears.endsOn })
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
  const empty = {
    today,
    years,
    courses,
    year,
    course,
    months: [] as MonthLine[],
    byCourse: [] as CourseLine[],
    byTurma: [] as TurmaLine[],
    byKind: [] as KindLine[],
    total: null as YearTotals | null,
    comparison: null as Comparison | null,
  };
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
  // Each student's turma that year (see above).
  const turmaSq = db
    .select({
      studentId: sql<string>`${s.students.id}`.as("turma_student_id"),
      classGroupId: sql<string | null>`coalesce(
        case when ${s.classGroups.academicYearId} = ${year.id}::uuid then ${s.students.classGroupId} end,
        (select o.class_group_id from offering_enrollments oe
           join offerings o on o.id = oe.offering_id
           join semesters se on se.id = o.semester_id
          where oe.student_id = ${s.students.id} and se.academic_year_id = ${year.id}::uuid
          group by o.class_group_id
          order by count(*) desc, o.class_group_id
          limit 1))`.as("turma_id"),
    })
    .from(s.students)
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(eq(s.students.tenantId, viewer.tenantId))
    .as("turma_sq");
  const month = sql<string>`to_char(${s.invoices.dueDate}, 'YYYY-MM')`;
  const paidMonth = sql<string>`to_char(${s.payments.paidAt} at time zone 'Africa/Luanda', 'YYYY-MM')`;
  const [dueRows, receivedRows, courseRows, turmaRows, kindRows, [all]] = await Promise.all([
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
      .select({ classGroupId: turmaSq.classGroupId, students: sql<number>`count(distinct ${s.students.id})::int`, ...totals })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .leftJoin(turmaSq, eq(turmaSq.studentId, s.students.id))
      .where(where)
      .groupBy(turmaSq.classGroupId),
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
  const groupIds = turmaRows.map((r) => r.classGroupId).filter((x): x is string => !!x);
  const groups = groupIds.length
    ? await db
        .select({ id: s.classGroups.id, code: s.classGroups.code, yearOfStudy: s.classGroups.yearOfStudy, course: s.courses.name })
        .from(s.classGroups)
        .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
        .where(and(eq(s.classGroups.tenantId, viewer.tenantId), inArray(s.classGroups.id, groupIds)))
    : [];
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  const byTurma: TurmaLine[] = turmaRows
    .map((r) => {
      const g = r.classGroupId ? groupOf.get(r.classGroupId) : undefined;
      return owed({ ...r, code: g?.code ?? null, course: g?.course ?? null, yearOfStudy: g?.yearOfStudy ?? null });
    })
    // By course, year and code; students without a turma last.
    .sort((a, b) =>
      a.code === null || b.code === null
        ? Number(a.code === null) - Number(b.code === null)
        : a.course!.localeCompare(b.course!, "pt") || a.yearOfStudy! - b.yearOfStudy! || a.code.localeCompare(b.code, "pt"),
    );
  const total = owed({ ...all, receivedCents: receivedRows.reduce((t, r) => t + r.receivedCents, 0) });

  // The year before, as it stands and, while this one is under way, as it stood a year ago.
  const previous = years.find((y) => y.startsOn < year.startsOn && y.id !== year.id) ?? null;
  let comparison: Comparison | null = null;
  if (previous) {
    const underWay = year.startsOn <= today && today <= year.endsOn;
    const atDate = underWay ? aYearEarlier(today) : null;
    const [previousNow, previousAtDate] = await Promise.all([
      yearTotals(viewer, previous, course?.id ?? null, today, null),
      atDate ? yearTotals(viewer, previous, course?.id ?? null, atDate, new Date(`${addDay(atDate)}T00:00:00+01:00`)) : Promise.resolve(null),
    ]);
    comparison = { previous: { id: previous.id, label: previous.label }, atDate, previousAtDate, previousNow };
  }
  return { ...empty, months, byCourse, byTurma, byKind, total, comparison };
}

const addDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * One year's totals, within the viewer's âmbito (and one course): as they
 * stand (`until` null), or as they stood when `until` began: the charges
 * issued by then, those cancelled since counted as live; payments made
 * before then and not yet reversed; overdue against `day`.
 */
async function yearTotals(viewer: Viewer, year: Year, courseId: string | null, day: string, until: Date | null): Promise<YearTotals> {
  const db = await getDb();
  const validThen = until
    ? sql`${s.payments.paidAt} < ${until} and (${s.payments.status} = 'valida' or ${s.payments.reversedAt} >= ${until})`
    : sql`${s.payments.status} = 'valida'`;
  const paidSq = db
    .select({ invoiceId: s.payments.invoiceId, paid: sql<number>`sum(${s.payments.amountCents})`.as("paid") })
    .from(s.payments)
    .where(and(eq(s.payments.tenantId, viewer.tenantId), validThen))
    .groupBy(s.payments.invoiceId)
    .as("paid_sq");
  const paid = sql`least(coalesce(${paidSq.paid}, 0), ${s.invoices.amountCents})`;
  const live = until ? sql`(${s.invoices.status} <> 'anulada' or ${s.invoices.cancelledAt} >= ${until})` : sql`${s.invoices.status} <> 'anulada'`;
  // Charges issued later don't exist yet then.
  const issued = until ? sql`${s.invoices.createdAt} < ${until}` : undefined;
  const n = (e: SQL) => sql<number>`coalesce(${e}, 0)::bigint`.mapWith(Number);
  const where = and(
    eq(s.invoices.tenantId, viewer.tenantId),
    eq(s.invoices.academicYearId, year.id),
    courseInScope(viewer, s.students.courseId),
    courseId ? eq(s.students.courseId, courseId) : undefined,
    issued,
  );
  const [[t], [received]] = await Promise.all([
    db
      .select({
        chargedCents: n(sql`sum(${s.invoices.amountCents}) filter (where ${live})`),
        paidCents: n(sql`sum(${paid}) filter (where ${live})`),
        overdueCents: n(sql`sum(${s.invoices.amountCents} - ${paid}) filter (where ${live} and ${s.invoices.dueDate} < ${day})`),
        finesCents: n(sql`sum(${s.invoices.amountCents}) filter (where ${live} and ${s.invoices.kind} = 'multa')`),
        cancelledCents: n(sql`sum(${s.invoices.amountCents}) filter (where not ${live})`),
        charges: sql<number>`(count(*) filter (where ${live}))::int`,
        students: sql<number>`count(distinct ${s.students.id}) filter (where ${live})::int`,
      })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .leftJoin(paidSq, eq(paidSq.invoiceId, s.invoices.id))
      .where(where),
    db
      .select({ cents: n(sql`sum(${s.payments.amountCents})`) })
      .from(s.payments)
      .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .where(and(where, validThen)),
  ]);
  return { ...t, owedCents: t.chargedCents - t.paidCents, receivedCents: received.cents };
}
