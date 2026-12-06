import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { formatReceiptNumber } from "@/lib/finance";
import {
  cancelInvoice,
  cashSummary,
  FinanceError,
  findStudents,
  getPaymentForStaff,
  getStudentAccount,
  listDebtors,
  recordPayment,
  reversePayment,
} from "./finance";

/**
 * The Tesouraria's operations against the seeded demo university, on
 * 4 December 2026: the demo student owes November (overdue) and December and
 * January (not yet due), 48 500 Kz each.
 */

const NOW = new Date("2026-12-04T10:00:00+01:00");
const TODAY = "2026-12-04";

async function viewerFor(email: string, extra: Partial<Viewer> = {}): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return {
    userId: u.id,
    tenantId: u.tenantId,
    role: u.role,
    fullName: u.fullName,
    email: u.email,
    grants: u.grants,
    scopeFacultyId: u.scopeFacultyId,
    scopeCourseId: u.scopeCourseId,
    ...extra,
  } as Viewer;
}

let cashier: Viewer; // Tesouraria role defaults
let head: Viewer; // Tesouraria + reversal and cancellation granted
let secretaria: Viewer; // no payment permissions
let otherFaculty: Viewer; // Tesouraria limited to a faculty that isn't the student's
let student: typeof schema.students.$inferSelect;
let studentUserId: string;

async function openInvoices() {
  const db = await getDb();
  return db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.studentId, student.id), ne(schema.invoices.status, "anulada"), ne(schema.invoices.status, "paga")))
    .orderBy(schema.invoices.dueDate);
}

async function invoice(id: string) {
  const db = await getDb();
  return (await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)))[0];
}

async function rejects(p: Promise<unknown>, message: RegExp) {
  const e = await p.then(
    () => null,
    (err) => err,
  );
  expect(e, `expected a refusal matching ${message}`).toBeInstanceOf(FinanceError);
  expect((e as Error).message).toMatch(message);
}

let ref = 0;
const txRef = () => `TRF-TESTE-${++ref}`;

/** A new charge for the demo student, so a test doesn't depend on what others paid. */
async function newCharge(amountCents = 48_500_00, extra: Partial<typeof schema.invoices.$inferInsert> = {}) {
  const db = await getDb();
  const [inv] = await db
    .insert(schema.invoices)
    .values({
      tenantId: student.tenantId,
      studentId: student.id,
      kind: "propina",
      description: `Propina de teste ${++ref}`,
      reference: `PTESTE${ref}`,
      amountCents,
      dueDate: "2026-12-10",
      ...extra,
    })
    .returning();
  return inv;
}

beforeAll(async () => {
  const db = await getDb();
  // The demo Tesouraria account is the head of the Tesouraria; a cashier has the role's defaults only.
  head = await viewerFor("tesouraria@unipalanca.test");
  expect(head.grants).toEqual(expect.arrayContaining(["pagamentos.anular", "facturas.anular"]));
  cashier = { ...head, grants: [] };
  secretaria = await viewerFor("academico@unipalanca.test");
  const [me] = await db.select().from(schema.users).where(eq(schema.users.email, "estudante@unipalanca.test"));
  studentUserId = me.id;
  [student] = await db.select().from(schema.students).where(eq(schema.students.userId, me.id));
  const [course] = await db
    .select({ facultyId: schema.departments.facultyId })
    .from(schema.courses)
    .innerJoin(schema.departments, eq(schema.departments.id, schema.courses.departmentId))
    .where(eq(schema.courses.id, student.courseId));
  const [other] = await db.select().from(schema.faculties).where(ne(schema.faculties.id, course.facultyId)).limit(1);
  otherFaculty = { ...cashier, scopeFacultyId: other.id };
});

describe("who may do what", () => {
  it("lets only the Tesouraria record payments", async () => {
    const [inv] = await openInvoices();
    await rejects(recordPayment(secretaria, { invoiceId: inv.id, amountCents: 1_000_00, method: "numerario" }, NOW), /permissão/);
    await rejects(findStudents(secretaria, student.studentNumber), /permissão/);
  });

  it("keeps reversals and cancellations for those granted them", async () => {
    const [inv] = await openInvoices();
    await rejects(cancelInvoice(cashier, inv.id, "Cobrança duplicada"), /permissão/);
    const p = await recordPayment(cashier, { invoiceId: inv.id, amountCents: 1_000_00, method: "numerario" }, NOW);
    await rejects(reversePayment(cashier, p.paymentId, "Valor errado"), /permissão/);
    await reversePayment(head, p.paymentId, "Valor errado", NOW);
  });

  it("hides students outside a scoped cashier's faculty, and refuses to touch their charges", async () => {
    const [inv] = await openInvoices();
    expect(await findStudents(otherFaculty, student.studentNumber, NOW)).toEqual([]);
    expect(await getStudentAccount(otherFaculty, student.id, NOW)).toBeNull();
    await rejects(recordPayment(otherFaculty, { invoiceId: inv.id, amountCents: 1_000_00, method: "numerario" }, NOW), /não encontrada/);
    expect((await listDebtors(otherFaculty, NOW)).rows.some((r) => r.studentId === student.id)).toBe(false);
  });
});

describe("recording payments", () => {
  it("records a partial and then a final payment, with receipts, log and notice", async () => {
    const db = await getDb();
    const [inv] = await openInvoices();
    const owed = inv.amountCents - (await getStudentAccount(cashier, student.id, NOW))!.invoices.find((i) => i.id === inv.id)!.paidCents;

    const first = await recordPayment(cashier, { invoiceId: inv.id, amountCents: 20_000_00, method: "numerario" }, NOW);
    expect(first).toMatchObject({ created: true, invoiceStatus: "parcial" });
    expect(first.receiptNumber).toMatch(/^RC-2026\/\d{5}$/);
    const second = await recordPayment(
      cashier,
      { invoiceId: inv.id, amountCents: owed - 20_000_00, method: "transferencia", transactionRef: txRef() },
      NOW,
    );
    expect(second.invoiceStatus).toBe("paga");
    expect(Number(second.receiptNumber.slice(-5))).toBe(Number(first.receiptNumber.slice(-5)) + 1);

    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.id, first.paymentId));
    expect(payment).toMatchObject({ recordedBy: cashier.userId, amountCents: 20_000_00, status: "valida" });
    const logged = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, first.paymentId));
    expect(logged).toEqual([expect.objectContaining({ action: "pagamento.registado", actorUserId: cashier.userId })]);
    const notices = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, studentUserId), eq(schema.notifications.href, `/estudante/propinas/recibo/${first.paymentId}`)));
    expect(notices).toHaveLength(1);
  });

  it("refuses wrong amounts, dates and missing references", async () => {
    const [inv] = await openInvoices();
    const base = { invoiceId: inv.id, method: "numerario" as const };
    await rejects(recordPayment(cashier, { ...base, amountCents: 0 }, NOW), /maior que zero/);
    await rejects(recordPayment(cashier, { ...base, amountCents: 10.5 }, NOW), /maior que zero/);
    await rejects(recordPayment(cashier, { ...base, amountCents: inv.amountCents + 1 }, NOW), /excede o que falta pagar \(48\s500,00\sKz\)/);
    await rejects(recordPayment(cashier, { ...base, amountCents: 1_000_00, paidOn: "2026-12-05" }, NOW), /futura/);
    await rejects(recordPayment(cashier, { ...base, amountCents: 1_000_00, paidOn: "2025-11-01" }, NOW), /mais de um ano/);
    await rejects(recordPayment(cashier, { ...base, amountCents: 1_000_00, method: "transferencia" }, NOW), /referência da transacção/);
  });

  it("records an earlier payment date, at midday in Luanda", async () => {
    const db = await getDb();
    const [inv] = await openInvoices();
    const p = await recordPayment(cashier, { invoiceId: inv.id, amountCents: 1_000_00, method: "deposito", transactionRef: txRef(), paidOn: "2026-12-01" }, NOW);
    const [row] = await db.select().from(schema.payments).where(eq(schema.payments.id, p.paymentId));
    expect(row.paidAt.toISOString()).toBe("2026-12-01T11:00:00.000Z");
    expect(row.recordedAt.toISOString()).toBe(NOW.toISOString());
  });

  it("refuses the same transfer twice, naming the first receipt", async () => {
    const [a, b] = await openInvoices();
    const ref = txRef();
    const first = await recordPayment(cashier, { invoiceId: a.id, amountCents: 1_000_00, method: "transferencia", transactionRef: ref }, NOW);
    await rejects(
      recordPayment(cashier, { invoiceId: b.id, amountCents: 1_000_00, method: "transferencia", transactionRef: ` ${ref.toLowerCase()} ` }, NOW),
      new RegExp(`já foi registada no recibo ${first.receiptNumber.replace("/", "\\/")}`),
    );
  });

  it("records a form submitted twice only once", async () => {
    const db = await getDb();
    const [inv] = await openInvoices();
    const input = { invoiceId: inv.id, amountCents: 1_000_00, method: "numerario" as const, requestKey: "chave-de-teste-1" };
    const [one, two] = await Promise.all([recordPayment(cashier, input, NOW), recordPayment(cashier, input, NOW)]);
    expect(one.paymentId).toBe(two.paymentId);
    expect([one.created, two.created].sort()).toEqual([false, true]);
    expect(await db.select().from(schema.payments).where(eq(schema.payments.requestKey, "chave-de-teste-1"))).toHaveLength(1);
  });

  it("lets only one of two cashiers collect the same balance", async () => {
    const [inv] = await openInvoices();
    const account = await getStudentAccount(cashier, student.id, NOW);
    const owed = account!.invoices.find((i) => i.id === inv.id)!.outstanding;
    const attempt = () => recordPayment(cashier, { invoiceId: inv.id, amountCents: owed, method: "numerario" }, NOW);
    const results = await Promise.allSettled([attempt(), attempt()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason.message).toMatch(/já está paga/);
    expect((await invoice(inv.id)).status).toBe("paga");
  });
});

describe("charges taken only in full", () => {
  async function wholeOnly(kinds: string[] | null) {
    const db = await getDb();
    await db
      .update(schema.institutions)
      .set({ settings: kinds ? sql`settings || ${JSON.stringify({ fullPaymentKinds: kinds })}::jsonb` : sql`settings - 'fullPaymentKinds'` })
      .where(eq(schema.institutions.id, student.tenantId));
  }

  it("refuses part of a propina when propinas are taken in full, takes the rest of one paid in part, and leaves other kinds alone", async () => {
    const before = await newCharge(10_000_00);
    await recordPayment(cashier, { invoiceId: before.id, amountCents: 4_000_00, method: "numerario" }, NOW);
    await wholeOnly(["propina"]);
    try {
      const fresh = await newCharge(10_000_00);
      await rejects(recordPayment(cashier, { invoiceId: fresh.id, amountCents: 5_000_00, method: "numerario" }, NOW), /só se paga por inteiro: registe 10\s000,00\sKz/);
      expect((await invoice(fresh.id)).status).toBe("pendente");
      // Paid in part before the rule: the rest, in one go.
      await rejects(recordPayment(cashier, { invoiceId: before.id, amountCents: 1_000_00, method: "numerario" }, NOW), /registe 6\s000,00\sKz/);
      await recordPayment(cashier, { invoiceId: before.id, amountCents: 6_000_00, method: "numerario" }, NOW);
      expect((await invoice(before.id)).status).toBe("paga");
      await recordPayment(cashier, { invoiceId: fresh.id, amountCents: 10_000_00, method: "numerario" }, NOW);
      expect((await invoice(fresh.id)).status).toBe("paga");
      // An emolumento still takes part.
      const fee = await newCharge(2_000_00, { kind: "emolumento" });
      await recordPayment(cashier, { invoiceId: fee.id, amountCents: 500_00, method: "numerario" }, NOW);
      expect((await invoice(fee.id)).status).toBe("parcial");
      // The account says which charges are taken in full.
      const account = (await getStudentAccount(cashier, student.id, NOW))!;
      expect(account.open.find((i) => i.id === fee.id)!.wholeOnly).toBe(false);
      expect(account.open.filter((i) => i.kind === "propina").every((i) => i.wholeOnly)).toBe(true);
    } finally {
      await wholeOnly(null);
    }
  });
});

describe("reversing payments", () => {
  it("needs a reason, reopens the charge, keeps the payment and tells the student", async () => {
    const db = await getDb();
    const [inv] = await openInvoices();
    const owed = (await getStudentAccount(cashier, student.id, NOW))!.invoices.find((i) => i.id === inv.id)!.outstanding;
    const p = await recordPayment(cashier, { invoiceId: inv.id, amountCents: owed, method: "numerario" }, NOW);
    expect(p.invoiceStatus).toBe("paga");

    await rejects(reversePayment(head, p.paymentId, "erro"), /motivo/);
    await reversePayment(head, p.paymentId, "Registado no estudante errado", NOW);
    expect((await invoice(inv.id)).status).not.toBe("paga");
    const [kept] = await db.select().from(schema.payments).where(eq(schema.payments.id, p.paymentId));
    expect(kept).toMatchObject({ status: "anulada", reversedBy: head.userId, reversalReason: "Registado no estudante errado" });
    await rejects(reversePayment(head, p.paymentId, "De novo, por engano"), /já foi anulado/);

    const notice = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, studentUserId), eq(schema.notifications.title, "Pagamento anulado")));
    expect(notice.some((n) => n.body.includes(p.receiptNumber))).toBe(true);
  });
});

describe("cancelling charges", () => {
  it("refuses a charge with payments, and cancels one without, with its unpaid late fee", async () => {
    const db = await getDb();
    const withPayments = await newCharge();
    await recordPayment(cashier, { invoiceId: withPayments.id, amountCents: 1_000_00, method: "numerario" }, NOW);
    await rejects(cancelInvoice(head, withPayments.id, "Cobrança duplicada"), /tem pagamentos/);

    const january = await newCharge(48_500_00, { dueDate: "2027-01-10" });
    // Give January a late fee so we can see it go with it.
    const [fine] = await db
      .insert(schema.invoices)
      .values({
        tenantId: january.tenantId,
        studentId: january.studentId,
        kind: "multa",
        description: "Multa por atraso (teste)",
        reference: `MT${january.reference}`,
        amountCents: 4_850_00,
        dueDate: TODAY,
        penaltyForId: january.id,
      })
      .returning();

    const result = await cancelInvoice(head, january.id, "Estudante com bolsa integral");
    expect(result.finesCancelled).toBe(1);
    expect(await invoice(january.id)).toMatchObject({ status: "anulada", cancelledBy: head.userId, cancellationReason: "Estudante com bolsa integral" });
    expect((await invoice(fine.id)).status).toBe("anulada");
    await rejects(recordPayment(cashier, { invoiceId: january.id, amountCents: 1_000_00, method: "numerario" }, NOW), /anulada/);
    await rejects(cancelInvoice(head, january.id, "Outra vez"), /já foi anulada/);
  });
});

describe("what the Tesouraria sees", () => {
  it("finds students by number, name or BI, and treats % and _ literally", async () => {
    const byNumber = await findStudents(cashier, student.studentNumber, NOW);
    expect(byNumber.map((r) => r.studentId)).toContain(student.id);
    const byName = await findStudents(cashier, "Edvânia", NOW);
    expect(byName.map((r) => r.studentId)).toContain(student.id);
    expect(await findStudents(cashier, "%%", NOW)).toEqual([]);
    expect(await findStudents(cashier, "a", NOW)).toEqual([]); // too short to search
  });

  it("shows an account whose totals agree with its charges and payments", async () => {
    const account = (await getStudentAccount(cashier, student.id, NOW))!;
    const live = account.invoices.filter((i) => i.status !== "anulada");
    expect(account.outstandingTotal).toBe(live.reduce((sum, i) => sum + Math.max(i.amountCents - i.paidCents, 0), 0));
    for (const i of live) expect(i.status).toBe(i.paidCents >= i.amountCents ? "paga" : i.paidCents > 0 ? "parcial" : "pendente");
    const [found] = await findStudents(cashier, student.studentNumber, NOW);
    expect(found.outstanding).toBe(account.outstandingTotal);
    expect(found.overdue).toBe(account.overdueTotal);
    expect(account.payments.some((p) => p.recordedByName === cashier.fullName)).toBe(true);
  });

  it("prints a receipt for staff, within scope", async () => {
    const account = (await getStudentAccount(cashier, student.id, NOW))!;
    const p = account.payments[0].payment;
    expect((await getPaymentForStaff(cashier, p.id))?.student.studentNumber).toBe(student.studentNumber);
    expect(await getPaymentForStaff(otherFaculty, p.id)).toBeNull();
  });

  it("lists debtors by what is overdue", async () => {
    const account = (await getStudentAccount(cashier, student.id, NOW))!;
    const { rows, total } = await listDebtors(cashier, NOW);
    const me = rows.find((r) => r.studentId === student.id);
    if (account.overdueTotal > 0) expect(me?.overdue).toBe(account.overdueTotal);
    else expect(me).toBeUndefined();
    expect(total).toBe(rows.reduce((sum, r) => sum + r.overdue, 0));
    expect(rows.every((r) => r.overdue > 0)).toBe(true);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].overdue).toBeGreaterThanOrEqual(rows[i].overdue);
  });

  it("closes the day: received and reversed, by method and cashier; a cashier without reports sees only their own", async () => {
    const day = await cashSummary(cashier, { day: TODAY }, NOW);
    expect(day.received.length).toBeGreaterThan(0);
    expect(day.received.every((r) => r.recordedBy === cashier.userId)).toBe(true);
    expect(day.totalCents).toBe(day.byMethod.reduce((sum, m) => sum + m.amountCents, 0));
    expect(day.reversed.length).toBeGreaterThan(0);
    // The list keeps reversed receipts, so the numbering shows no gaps; the totals leave them out.
    expect(day.issued.some((r) => r.reversedAt)).toBe(true);
    expect(day.received).toEqual(day.issued.filter((r) => r.reversedAt === null));

    // Someone else's payment today, by the administrator.
    const admin = await viewerFor("admin@unipalanca.test");
    const inv = await newCharge();
    await recordPayment(admin, { invoiceId: inv.id, amountCents: 500_00, method: "numerario" }, NOW);
    const everyone = await cashSummary(cashier, { day: TODAY }, NOW);
    expect(everyone.byCashier.map((c) => c.key)).toEqual(expect.arrayContaining([cashier.fullName, admin.fullName]));

    const withoutReports: Viewer = { ...secretaria, grants: ["pagamentos.registar"] };
    const own = await cashSummary(withoutReports, { day: TODAY, cashierId: admin.userId }, NOW);
    expect(own.cashierId).toBe(withoutReports.userId);
    expect(own.received).toEqual([]);

    const otherDay = await cashSummary(cashier, { day: "2026-12-03" }, NOW);
    expect(otherDay.received.every((r) => r.recordedAt < new Date("2026-12-04T00:00:00+01:00"))).toBe(true);
  });

  it("numbers today's receipts in this year's sequence", async () => {
    const day = await cashSummary(cashier, { day: TODAY }, NOW);
    const numbers = day.issued.map((r) => r.receiptNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.every((n) => n.startsWith("RC-2026/"))).toBe(true);
    expect(formatReceiptNumber(2026, 1)).toBe("RC-2026/00001");
  });
});
