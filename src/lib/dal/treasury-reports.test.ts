import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordPayment, reversePayment } from "./finance";
import { aYearEarlier, treasuryReport, type ReportLine } from "./treasury-reports";

/**
 * Tesouraria reports on the seeded demo university, 4 December 2026, year
 * 2026/2027: confirmation fees paid in September, propinas from October
 * (October paid, November overdue, December and January still to come).
 */

const NOW = new Date("2026-12-04T10:00:00+01:00");

let head: Viewer;
let secretaria: Viewer;
let ay: string;
let student: typeof schema.students.$inferSelect;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants } as Viewer;
}

const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0);

beforeAll(async () => {
  head = await viewerFor("tesouraria@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  const db = await getDb();
  [{ id: ay }] = await db.select({ id: schema.academicYears.id }).from(schema.academicYears).where(eq(schema.academicYears.label, "2026/2027"));
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "estudante@unipalanca.test"));
  [student] = await db.select().from(schema.students).where(eq(schema.students.userId, u.id));
});

describe("Tesouraria reports", () => {
  it("are for those with the reports permission", async () => {
    await expect(treasuryReport(secretaria, {}, NOW)).rejects.toThrow(/permissão/);
  });

  it("add up: charged = paid + owed, and every view totals the same", async () => {
    const r = await treasuryReport(head, {}, NOW);
    expect(r.year?.label).toBe("2026/2027"); // the current year by default
    const t = r.total!;
    expect(t.chargedCents).toBeGreaterThan(0);
    expect(t.chargedCents).toBe(t.paidCents + t.owedCents);
    for (const view of [r.months, r.byCourse, r.byTurma, r.byKind] as ReportLine[][]) {
      expect(sum(view, (x) => x.chargedCents)).toBe(t.chargedCents);
      expect(sum(view, (x) => x.owedCents)).toBe(t.owedCents);
      expect(sum(view, (x) => x.overdueCents)).toBe(t.overdueCents);
    }
    expect(sum(r.months, (m) => m.receivedCents)).toBe(t.receivedCents);

    // Months follow the due dates; nothing due in December is overdue on the 4th, November all is.
    const nov = r.months.find((m) => m.month === "2026-11")!;
    const dec = r.months.find((m) => m.month === "2026-12")!;
    expect(nov.overdueCents).toBe(nov.owedCents);
    expect(dec.overdueCents).toBe(0);
    expect(r.months.map((m) => m.month)).toEqual([...r.months.map((m) => m.month)].sort());

    // Received matches the valid payments on this year's charges.
    const db = await getDb();
    const [{ cents }] = await db
      .select({ cents: sql<number>`coalesce(sum(${schema.payments.amountCents}), 0)::bigint`.mapWith(Number) })
      .from(schema.payments)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.payments.invoiceId))
      .where(and(eq(schema.invoices.academicYearId, ay), eq(schema.payments.status, "valida")));
    expect(t.receivedCents).toBe(cents);
  });

  it("count a payment in the month it was received, and drop it when reversed", async () => {
    const db = await getDb();
    const before = await treasuryReport(head, {}, NOW);
    const [inv] = await db
      .insert(schema.invoices)
      .values({
        tenantId: student.tenantId,
        studentId: student.id,
        academicYearId: ay,
        kind: "emolumento",
        description: "Segunda via do cartão",
        reference: "EREL0001",
        amountCents: 5_000_00,
        dueDate: "2026-12-15",
      })
      .returning();
    const p = await recordPayment(head, { invoiceId: inv.id, amountCents: 3_000_00, method: "numerario", paidOn: "2026-12-03" }, NOW);

    const after = await treasuryReport(head, {}, NOW);
    const month = (r: typeof after, m: string) => r.months.find((x) => x.month === m)!;
    expect(month(after, "2026-12").receivedCents - month(before, "2026-12").receivedCents).toBe(3_000_00);
    expect(month(after, "2026-12").chargedCents - month(before, "2026-12").chargedCents).toBe(5_000_00);
    expect(month(after, "2026-12").owedCents - month(before, "2026-12").owedCents).toBe(2_000_00);
    expect(after.byKind.find((k) => k.kind === "emolumento")).toMatchObject({ chargedCents: 5_000_00, paidCents: 3_000_00 });

    await reversePayment(head, p.paymentId, "Valor lançado na conta errada");
    const reversed = await treasuryReport(head, {}, NOW);
    expect(month(reversed, "2026-12").receivedCents).toBe(month(before, "2026-12").receivedCents);
    expect(reversed.byKind.find((k) => k.kind === "emolumento")).toMatchObject({ chargedCents: 5_000_00, paidCents: 0, owedCents: 5_000_00 });
  });

  it("filter by year and course, and keep to the viewer's âmbito", async () => {
    const db = await getDb();
    const [prev] = await db.select({ id: schema.academicYears.id }).from(schema.academicYears).where(eq(schema.academicYears.label, "2025/2026"));
    const last = await treasuryReport(head, { academicYearId: prev.id }, NOW);
    expect(last.year?.label).toBe("2025/2026");
    expect(last.months[0].month).toBe("2025-09");
    expect(last.total!.owedCents).toBe(0); // the seed has last year all paid

    const one = await treasuryReport(head, { courseId: student.courseId }, NOW);
    expect(one.course?.id).toBe(student.courseId);
    expect(one.byCourse.map((c) => c.courseId)).toEqual([student.courseId]);
    const ignored = await treasuryReport(head, { courseId: "not-a-course", academicYearId: "x" }, NOW);
    expect(ignored.course).toBeNull();
    expect(ignored.year?.label).toBe("2026/2027");

    const [faculty] = await db.insert(schema.faculties).values({ tenantId: head.tenantId, code: "FREL", name: "Faculdade Sem Cursos" }).returning();
    const scoped = await treasuryReport({ ...head, scopeFacultyId: faculty.id }, {}, NOW);
    expect(scoped.courses).toEqual([]);
    expect(scoped.total).toBeNull();
  });

  it("split by turma: the one a student is in that year, else where they took most disciplinas, else none", async () => {
    const db = await getDb();
    const r = await treasuryReport(head, {}, NOW);
    const turmaOf = (rows: typeof r.byTurma, code: string | null) => rows.find((t) => t.code === code);
    // This year the demo student is in EI2-M1.
    const ei2 = turmaOf(r.byTurma, "EI2-M1")!;
    expect(ei2).toMatchObject({ course: "Engenharia Informática", yearOfStudy: 2 });
    expect(ei2.students).toBeGreaterThan(0);
    expect(sum(r.byTurma, (t) => t.students)).toBe(r.total!.students);
    // Last year she was in EI1-M1: taken from the disciplinas she took then.
    const [prev] = await db.select({ id: schema.academicYears.id }).from(schema.academicYears).where(eq(schema.academicYears.label, "2025/2026"));
    const last = await treasuryReport(head, { academicYearId: prev.id }, NOW);
    expect(last.byTurma.map((t) => t.code)).toContain("EI1-M1");
    // A student with no turma and no disciplinas that year is "Sem turma", listed last.
    const [orphan] = await db
      .select({ id: schema.students.id })
      .from(schema.students)
      .where(and(eq(schema.students.tenantId, head.tenantId), sql`${schema.students.id} <> ${student.id}`))
      .limit(1);
    const [lone] = await db
      .insert(schema.invoices)
      .values({ tenantId: head.tenantId, studentId: orphan.id, academicYearId: ay, kind: "emolumento", description: "Declaração", reference: "EREL0002", amountCents: 1_000_00, dueDate: "2026-12-20" })
      .returning();
    const [{ classGroupId }] = await db.select({ classGroupId: schema.students.classGroupId }).from(schema.students).where(eq(schema.students.id, orphan.id));
    await db.update(schema.students).set({ classGroupId: null }).where(eq(schema.students.id, orphan.id));
    await db.execute(sql`delete from offering_enrollments where student_id = ${orphan.id} and offering_id in (select o.id from offerings o join semesters se on se.id = o.semester_id where se.academic_year_id = ${ay})`);
    try {
      const without = await treasuryReport(head, {}, NOW);
      const none = without.byTurma.at(-1)!;
      expect(none).toMatchObject({ classGroupId: null, code: null, students: 1 });
      expect(none.chargedCents).toBeGreaterThanOrEqual(1_000_00);
      expect(sum(without.byTurma, (t) => t.chargedCents)).toBe(without.total!.chargedCents);
    } finally {
      await db.update(schema.students).set({ classGroupId }).where(eq(schema.students.id, orphan.id));
      await db.delete(schema.invoices).where(eq(schema.invoices.id, lone.id));
    }
  });

  it("compare the year with the one before: as it stands, and as it stood on the same date a year ago", async () => {
    const db = await getDb();
    const r = await treasuryReport(head, {}, NOW);
    const c = r.comparison!;
    expect(c.previous.label).toBe("2025/2026");
    expect(c.atDate).toBe("2025-12-04");
    // As it stands: the same totals as the 2025/2026 report.
    const last = await treasuryReport(head, { academicYearId: c.previous.id }, NOW);
    expect(c.previousNow).toEqual(last.total);
    expect(last.comparison).toBeNull(); // nothing before it
    // A year ago: the same charges, paid only by what had come in by the end of 4 December 2025.
    const then = c.previousAtDate!;
    expect(then.chargedCents).toBe(c.previousNow.chargedCents);
    const until = new Date("2025-12-05T00:00:00+01:00");
    const [{ cents }] = await db
      .select({ cents: sql<number>`coalesce(sum(${schema.payments.amountCents}), 0)::bigint`.mapWith(Number) })
      .from(schema.payments)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.payments.invoiceId))
      .where(and(eq(schema.invoices.academicYearId, c.previous.id), eq(schema.payments.status, "valida"), sql`${schema.payments.paidAt} < ${until}`));
    expect(then.receivedCents).toBe(cents);
    expect(then.paidCents).toBeLessThan(c.previousNow.paidCents);
    expect(then.chargedCents).toBe(then.paidCents + then.owedCents);
    // What was due by then and unpaid was overdue then.
    expect(then.overdueCents).toBeLessThanOrEqual(then.owedCents);

    // A payment of last year reversed today still counted a year ago, not now.
    const [paidThen] = await db
      .select({ id: schema.payments.id, amount: schema.payments.amountCents })
      .from(schema.payments)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.payments.invoiceId))
      .where(and(eq(schema.invoices.academicYearId, c.previous.id), eq(schema.payments.status, "valida"), sql`${schema.payments.paidAt} < ${until}`))
      .limit(1);
    await reversePayment(head, paidThen.id, "Recibo emitido em duplicado", NOW);
    const after = (await treasuryReport(head, {}, NOW)).comparison!;
    expect(after.previousAtDate!.paidCents).toBe(then.paidCents);
    expect(after.previousNow.paidCents).toBe(c.previousNow.paidCents - paidThen.amount);

    // A charge of last year issued since (a late document fee, say) counts now, not a year ago.
    await db.insert(schema.invoices).values({
      tenantId: student.tenantId,
      studentId: student.id,
      academicYearId: c.previous.id,
      kind: "emolumento",
      description: "Certificado de 2025/2026",
      reference: "EREL0003",
      amountCents: 2_000_00,
      dueDate: "2026-07-31",
      createdAt: NOW,
    });
    const later = (await treasuryReport(head, {}, NOW)).comparison!;
    expect(later.previousAtDate!.chargedCents).toBe(then.chargedCents);
    expect(later.previousNow.chargedCents).toBe(c.previousNow.chargedCents + 2_000_00);
  });

  it("find the same day a year earlier", () => {
    expect(aYearEarlier("2026-12-04")).toBe("2025-12-04");
    expect(aYearEarlier("2028-02-29")).toBe("2027-02-28");
  });
});
