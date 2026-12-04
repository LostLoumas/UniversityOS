import { describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  formatReceiptNumber,
  formatVerificationCode,
  invoiceStatusFor,
  normalizeVerificationCode,
} from "@/lib/finance";
import { applyFeeRules } from "./fees";
import { nextReceiptNumber, paidOn, recomputeInvoiceStatus } from "./ledger";
import { getFinance } from "./student";

/**
 * Payments and invoices as one ledger, against the seeded demo university:
 * an invoice's status always follows its valid payments, payments are
 * reversed rather than deleted, and receipt numbers never repeat.
 */

async function setup() {
  const db = await getDb();
  const [inst] = await db.select().from(schema.institutions);
  const [student] = await db.select().from(schema.students).limit(1);
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, student.userId));
  const viewer: Viewer = { userId: user.id, tenantId: user.tenantId, role: user.role, fullName: user.fullName, email: user.email } as Viewer;
  const invoicesOf = (status: "paga" | "pendente") =>
    db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.studentId, student.id), eq(schema.invoices.status, status), eq(schema.invoices.kind, "propina")))
      .orderBy(schema.invoices.dueDate);
  return { db, inst, student, viewer, invoicesOf };
}

/** Error text of a failed query, including the database's own reason. */
async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return `${err.message ?? ""} ${err.cause?.message ?? ""}`;
  }
  throw new Error("expected the query to fail");
}

let ref = 0;
const uniqueRef = () => `TESTE-${Date.now()}-${++ref}`;

async function pay(db: DB, invoice: typeof schema.invoices.$inferSelect, amountCents: number, transactionRef: string | null = uniqueRef()) {
  return db.transaction(async (tx) => {
    const receiptNumber = await nextReceiptNumber(tx as unknown as DB, invoice.tenantId);
    const [p] = await tx
      .insert(schema.payments)
      .values({
        tenantId: invoice.tenantId,
        studentId: invoice.studentId,
        invoiceId: invoice.id,
        amountCents,
        method: "numerario",
        transactionRef,
        receiptNumber,
        paidAt: new Date(),
      })
      .returning();
    await recomputeInvoiceStatus(tx as unknown as DB, invoice.id);
    return p;
  });
}

async function reverse(db: DB, paymentId: string, invoiceId: string) {
  await db.transaction(async (tx) => {
    await tx
      .update(schema.payments)
      .set({ status: "anulada", reversedAt: new Date(), reversalReason: "Registado na factura errada" })
      .where(eq(schema.payments.id, paymentId));
    await recomputeInvoiceStatus(tx as unknown as DB, invoiceId);
  });
}

describe("ledger rules", () => {
  it("derives an invoice's status from what was paid", () => {
    expect(invoiceStatusFor(48_500_00, 0)).toBe("pendente");
    expect(invoiceStatusFor(48_500_00, 20_000_00)).toBe("parcial");
    expect(invoiceStatusFor(48_500_00, 48_500_00)).toBe("paga");
    expect(invoiceStatusFor(48_500_00, 50_000_00)).toBe("paga");
    expect(invoiceStatusFor(0, 0)).toBe("pendente"); // never "paga" without a payment
  });

  it("formats receipt numbers and verification codes", () => {
    expect(formatReceiptNumber(2026, 42)).toBe("RC-2026/00042");
    expect(formatVerificationCode("3F9A0C1B77DE42B1")).toBe("3F9A-0C1B-77DE-42B1");
    expect(normalizeVerificationCode(" 3f9a-0c1b 77de-42b1 ")).toBe("3F9A0C1B77DE42B1");
    expect(normalizeVerificationCode("3F9A-0C1B")).toBeNull();
  });
});

describe("the seeded ledger", () => {
  it("has every invoice's status matching its payments", async () => {
    const { db } = await setup();
    const rows = await db
      .select({
        amount: schema.invoices.amountCents,
        status: schema.invoices.status,
        paid: sql<number>`coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = "invoices"."id" and p.status = 'valida'), 0)::bigint`.mapWith(Number),
      })
      .from(schema.invoices);
    expect(rows.filter((r) => r.status === "paga").length).toBeGreaterThan(0);
    for (const r of rows.filter((r) => r.status !== "anulada")) expect(r.status).toBe(invoiceStatusFor(r.amount, r.paid));
  });

  it("gives every payment its own verification code", async () => {
    const { db } = await setup();
    const codes = (await db.select({ code: schema.payments.verificationCode }).from(schema.payments)).map((r) => r.code);
    expect(codes.every((c) => /^[0-9A-F]{16}$/.test(c))).toBe(true);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("recording and reversing payments", () => {
  it("moves an invoice from pendente to parcial to paga, and back when a payment is reversed", async () => {
    const { db, invoicesOf } = await setup();
    const [invoice] = await invoicesOf("pendente");
    const first = await pay(db, invoice, 20_000_00);
    expect((await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id)))[0].status).toBe("parcial");
    await pay(db, invoice, invoice.amountCents - 20_000_00);
    expect((await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id)))[0].status).toBe("paga");

    await reverse(db, first.id, invoice.id);
    expect(await paidOn(db, invoice.id)).toBe(invoice.amountCents - 20_000_00);
    expect((await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id)))[0].status).toBe("parcial");
    // The reversed payment is still there, with its reason.
    const [kept] = await db.select().from(schema.payments).where(eq(schema.payments.id, first.id));
    expect(kept).toMatchObject({ status: "anulada", reversalReason: "Registado na factura errada" });
  });

  it("leaves a cancelled invoice cancelled", async () => {
    const { db, invoicesOf } = await setup();
    const [, invoice] = await invoicesOf("pendente");
    await db
      .update(schema.invoices)
      .set({ status: "anulada", cancelledAt: new Date(), cancellationReason: "Teste" })
      .where(eq(schema.invoices.id, invoice.id));
    expect(await recomputeInvoiceStatus(db, invoice.id)).toBe("anulada");
  });

  it("shows the student only valid payments in totals, and reopens a reversed invoice", async () => {
    const { db, viewer, invoicesOf } = await setup();
    const before = await getFinance(viewer);
    const [paid] = await invoicesOf("paga");
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.invoiceId, paid.id));
    await reverse(db, payment.id, paid.id);

    const after = await getFinance(viewer);
    expect(after.paidTotal).toBe(before.paidTotal - payment.amountCents);
    expect(after.open.some((i) => i.id === paid.id)).toBe(true);
    expect(after.payments.find((p) => p.payment.id === payment.id)?.payment.status).toBe("anulada");
  });

  it("lets fee rules fine a propina whose payment was reversed", async () => {
    const { db, inst, student } = await setup();
    const [now] = await db.select({ settings: schema.institutions.settings }).from(schema.institutions).where(eq(schema.institutions.id, inst.id));
    await db
      .update(schema.institutions)
      .set({ settings: { ...now.settings, lateFeePercent: 10, lateFeeFrom: "2026-01-01", paymentReminderDays: 0 } })
      .where(eq(schema.institutions.id, inst.id));
    const [october] = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.studentId, student.id), eq(schema.invoices.kind, "propina"), eq(schema.invoices.dueDate, "2026-10-10")));
    expect(october.status).toBe("paga");
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.invoiceId, october.id));
    await reverse(db, payment.id, october.id);

    await applyFeeRules(inst.id, { studentId: student.id, today: "2026-10-20" });
    const fines = await db.select().from(schema.invoices).where(eq(schema.invoices.penaltyForId, october.id));
    expect(fines).toHaveLength(1);
  });
});

describe("fee rules with partial payments", () => {
  it("fines only what is still owed", async () => {
    const { db, inst, student } = await setup();
    const [now] = await db.select({ settings: schema.institutions.settings }).from(schema.institutions).where(eq(schema.institutions.id, inst.id));
    await db
      .update(schema.institutions)
      .set({ settings: { ...now.settings, lateFeePercent: 10, lateFeeFrom: "2026-01-01", paymentReminderDays: 0 } })
      .where(eq(schema.institutions.id, inst.id));
    const [december] = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.studentId, student.id), eq(schema.invoices.kind, "propina"), eq(schema.invoices.dueDate, "2026-12-10")));
    await pay(db, december, 30_000_00);

    await applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-11" });
    const [fine] = await db.select().from(schema.invoices).where(eq(schema.invoices.penaltyForId, december.id));
    expect(fine.amountCents).toBe(((december.amountCents - 30_000_00) * 10) / 100);
  });
});

describe("database guarantees", () => {
  it("refuses a second invoice with the same reference", async () => {
    const { db, invoicesOf } = await setup();
    const [invoice] = await invoicesOf("pendente");
    const copy = { ...invoice, id: undefined, createdAt: undefined, status: "pendente" as const };
    expect(await failure(db.insert(schema.invoices).values(copy))).toMatch(/invoices_tenant_reference_uq/);
  });

  it("refuses the same transaction twice, unless the first was reversed", async () => {
    const { db, invoicesOf } = await setup();
    const [a, b] = await invoicesOf("pendente");
    const txRef = uniqueRef();
    const first = await pay(db, a, 1_000_00, txRef);
    expect(await failure(pay(db, b, 1_000_00, txRef))).toMatch(/payments_transaction_uq/);
    await reverse(db, first.id, a.id);
    await expect(pay(db, b, 1_000_00, txRef)).resolves.toBeTruthy();
  });

  it("refuses zero amounts, reversals without a reason and cancellations without a date", async () => {
    const { db, invoicesOf } = await setup();
    const [invoice] = await invoicesOf("pendente");
    expect(await failure(pay(db, invoice, 0))).toMatch(/payments_amount_positive/);
    const p = await pay(db, invoice, 1_000_00);
    expect(
      await failure(db.update(schema.payments).set({ status: "anulada", reversedAt: new Date() }).where(eq(schema.payments.id, p.id))),
    ).toMatch(/payments_reversal_complete/);
    expect(await failure(db.update(schema.invoices).set({ status: "anulada" }).where(eq(schema.invoices.id, invoice.id)))).toMatch(
      /invoices_cancellation_complete/,
    );
  });
});

describe("receipt numbers", () => {
  it("continue after the seeded receipts and never repeat, even at the same moment", async () => {
    const { db, inst } = await setup();
    const at = new Date("2026-03-01T10:00:00+01:00");
    const [seeded] = await db
      .select({ last: schema.receiptCounters.lastValue })
      .from(schema.receiptCounters)
      .where(and(eq(schema.receiptCounters.tenantId, inst.id), eq(schema.receiptCounters.year, 2026)));
    expect(seeded?.last).toBeGreaterThan(0);

    const numbers = await Promise.all(
      Array.from({ length: 8 }, () => db.transaction((tx) => nextReceiptNumber(tx as unknown as DB, inst.id, at))),
    );
    expect(new Set(numbers).size).toBe(8);
    expect(numbers.toSorted()[0]).toBe(formatReceiptNumber(2026, seeded.last + 1));
  });

  it("give the number back when the payment fails", async () => {
    const { db, inst } = await setup();
    const at = new Date("2028-06-01T10:00:00+01:00");
    const first = await db.transaction((tx) => nextReceiptNumber(tx as unknown as DB, inst.id, at));
    await expect(
      db.transaction(async (tx) => {
        await nextReceiptNumber(tx as unknown as DB, inst.id, at);
        throw new Error("payment failed");
      }),
    ).rejects.toThrow("payment failed");
    const next = await db.transaction((tx) => nextReceiptNumber(tx as unknown as DB, inst.id, at));
    expect([first, next]).toEqual([formatReceiptNumber(2028, 1), formatReceiptNumber(2028, 2)]);
  });

  it("start each year at 1, in Luanda time", async () => {
    const { db, inst } = await setup();
    // 31 Dec 2029, 23:30 UTC is already 1 Jan 2030 in Luanda.
    const n = await db.transaction((tx) => nextReceiptNumber(tx as unknown as DB, inst.id, new Date("2029-12-31T23:30:00Z")));
    expect(n).toBe(formatReceiptNumber(2030, 1));
  });
});
