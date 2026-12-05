import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordPayment, reversePayment } from "./finance";
import { treasuryReport, type ReportLine } from "./treasury-reports";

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
    for (const view of [r.months, r.byCourse, r.byKind] as ReportLine[][]) {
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
});
