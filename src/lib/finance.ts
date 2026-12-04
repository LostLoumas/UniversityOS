/**
 * Rules for money that don't need the database: an invoice's status, receipt
 * numbers and receipt verification codes.
 */

export type InvoiceStatus = "pendente" | "parcial" | "paga" | "anulada";

/**
 * What an invoice's status must be, given what has been validly paid on it.
 * An invoice is "paga" only when payments cover it, never by hand.
 */
export function invoiceStatusFor(amountCents: number, paidCents: number): Exclude<InvoiceStatus, "anulada"> {
  if (amountCents > 0 && paidCents >= amountCents) return "paga";
  if (paidCents > 0) return "parcial";
  return "pendente";
}

/** RC-2026/00042 */
export function formatReceiptNumber(year: number, n: number) {
  return `RC-${year}/${String(n).padStart(5, "0")}`;
}

/** Stored as 16 hex characters; printed in groups of four: 3F9A-0C1B-77DE-42B1. */
export function formatVerificationCode(code: string) {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** What someone typed or scanned, as stored; null when it can't be a code. */
export function normalizeVerificationCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[^0-9A-F]/g, "");
  return code.length === 16 ? code : null;
}
