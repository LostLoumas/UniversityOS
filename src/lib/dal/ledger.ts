import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { schema as s, type DB } from "@/db";
import { formatReceiptNumber, invoiceStatusFor } from "@/lib/finance";
import { todayInLuanda } from "@/lib/locale";

/**
 * The two operations that keep payments and invoices consistent. They take
 * the caller's transaction: every payment, reversal or cancellation calls
 * them in the same transaction as its own write.
 */

/** Total validly paid on an invoice (reversed payments don't count). */
export async function paidOn(tx: DB, invoiceId: string) {
  const [row] = await tx
    .select({ paid: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number) })
    .from(s.payments)
    .where(and(eq(s.payments.invoiceId, invoiceId), eq(s.payments.status, "valida")));
  return row?.paid ?? 0;
}

/**
 * Set an invoice's status from its valid payments and return it. A cancelled
 * invoice stays cancelled. Lock the invoice row first (select … for update)
 * when payments may be recorded concurrently.
 */
export async function recomputeInvoiceStatus(tx: DB, invoiceId: string) {
  const [invoice] = await tx
    .select({ amount: s.invoices.amountCents, status: s.invoices.status })
    .from(s.invoices)
    .where(eq(s.invoices.id, invoiceId));
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`);
  if (invoice.status === "anulada") return invoice.status;
  const status = invoiceStatusFor(invoice.amount, await paidOn(tx, invoiceId));
  if (status !== invoice.status) await tx.update(s.invoices).set({ status }).where(eq(s.invoices.id, invoiceId));
  return status;
}

/**
 * The next receipt number for this university in the current year (Luanda
 * time). Atomic: concurrent payments get different numbers, and a payment
 * whose transaction fails gives its number back.
 */
export async function nextReceiptNumber(tx: DB, tenantId: string, now = new Date()) {
  const year = Number(todayInLuanda(now).slice(0, 4));
  const [row] = await tx
    .insert(s.receiptCounters)
    .values({ tenantId, year, lastValue: 1 })
    .onConflictDoUpdate({
      target: [s.receiptCounters.tenantId, s.receiptCounters.year],
      set: { lastValue: sql`${s.receiptCounters.lastValue} + 1` },
    })
    .returning({ n: s.receiptCounters.lastValue });
  return formatReceiptNumber(year, row.n);
}
