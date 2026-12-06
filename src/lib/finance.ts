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

/** The kinds of charge, in the order the settings list them. */
export const INVOICE_KINDS = ["propina", "matricula", "inscricao", "emolumento", "multa"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

/**
 * The kinds of charge the Tesouraria takes only in full (Definições →
 * Propinas): a payment on one is what is still owed, never part of it.
 * Missing or empty = any part is accepted.
 */
export function fullPaymentKinds(settings: { fullPaymentKinds?: readonly string[] } | null | undefined): InvoiceKind[] {
  const chosen = new Set(settings?.fullPaymentKinds ?? []);
  return INVOICE_KINDS.filter((k) => chosen.has(k));
}

export const paidInFullOnly = (settings: { fullPaymentKinds?: readonly string[] } | null | undefined, kind: string) =>
  fullPaymentKinds(settings).includes(kind as InvoiceKind);

/** Every method but cash leaves a reference (talão, comprovativo): it must be entered. */
export function needsReference(method: string) {
  return method !== "numerario";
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

/**
 * The payer's name as the public receipt check shows it: enough to compare
 * with the paper, not a full identity. "Edvânia Manuel Sebastião" → "Edvânia M. S."
 */
export function maskHolderName(fullName: string) {
  const [first, ...rest] = fullName.trim().split(/\s+/);
  return [first, ...rest.map((w) => `${w.charAt(0).toUpperCase()}.`)].join(" ");
}

/**
 * An amount typed at the counter, in kwanzas, to cents: "48 500,00",
 * "48500", "48.500,50" and "48500.5" all work. Null when it isn't an amount.
 */
export function parseKz(input: string): number | null {
  let t = input.replace(/[\s  ]/g, "").replace(/(kz|aoa)$/i, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** Cents as an editable amount: 4850000 → "48 500,00". */
export function kzInput(cents: number) {
  const whole = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${whole},${String(cents % 100).padStart(2, "0")}`;
}
