import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { tenantSlug } from "@/lib/config";
import { maskHolderName, normalizeVerificationCode } from "@/lib/finance";
import { LIMITS, minutesBlocked, recordFailure, throttleKey } from "./throttle";

/**
 * The public check behind /verificar: anyone holding a receipt or an issued
 * document (an employer, a scholarship office, a parent) can confirm it is
 * genuine and, for a receipt, still valid. It shows what the paper shows,
 * minus personal details: no student number, BI, course or full name.
 */

export type VerifiedReceipt = {
  institution: string;
  nif: string | null;
  receiptNumber: string;
  paidAt: Date;
  amountCents: number;
  description: string;
  /** First name and initials, e.g. "Edvânia M. S.". */
  holder: string;
  valid: boolean;
  reversedAt: Date | null;
};

export type VerifiedDocument = {
  institution: string;
  nif: string | null;
  title: string;
  issuedAt: Date;
  /** First name and initials. */
  holder: string;
  /** False once the Secretaria annulled it; the reason stays private. */
  valid: boolean;
  annulledAt: Date | null;
};

export type ReceiptCheck =
  | { result: "invalid" }
  | { result: "blocked"; minutes: number }
  | { result: "unknown" }
  | { result: "found"; receipt: VerifiedReceipt }
  | { result: "document"; document: VerifiedDocument };

/**
 * Look a code up. A code that is well formed but unknown counts against the
 * address; after `LIMITS.verifyIp` of them in the window the address is
 * refused, known codes included. A malformed code is a typing mistake and
 * costs nothing.
 */
export async function checkVerificationCode(input: string, ip: string | null, now = new Date()): Promise<ReceiptCheck> {
  const code = normalizeVerificationCode(input);
  if (!code) return { result: "invalid" };

  const keys = ip ? [throttleKey("verificar:ip", ip, LIMITS.verifyIp)] : [];
  const wait = await minutesBlocked(keys, now);
  if (wait > 0) return { result: "blocked", minutes: wait };

  const db = await getDb();
  const [row] = await db
    .select({
      institution: s.institutions.name,
      nif: s.institutions.nif,
      receiptNumber: s.payments.receiptNumber,
      paidAt: s.payments.paidAt,
      amountCents: s.payments.amountCents,
      description: s.invoices.description,
      fullName: s.users.fullName,
      status: s.payments.status,
      reversedAt: s.payments.reversedAt,
    })
    .from(s.payments)
    .innerJoin(s.institutions, eq(s.institutions.id, s.payments.tenantId))
    .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
    .innerJoin(s.students, eq(s.students.id, s.payments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.payments.verificationCode, code), eq(s.institutions.slug, tenantSlug())))
    .limit(1);

  if (!row) {
    // Not a receipt: perhaps an issued declaration or certificate.
    const [doc] = await db
      .select({
        institution: s.institutions.name,
        nif: s.institutions.nif,
        title: s.academicDocuments.title,
        issuedAt: s.academicDocuments.issuedAt,
        fullName: s.users.fullName,
        status: s.academicDocuments.status,
        annulledAt: s.academicDocuments.annulledAt,
      })
      .from(s.academicDocuments)
      .innerJoin(s.institutions, eq(s.institutions.id, s.academicDocuments.tenantId))
      .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .where(
        and(
          eq(s.academicDocuments.verificationCode, code),
          eq(s.institutions.slug, tenantSlug()),
          inArray(s.academicDocuments.status, ["disponivel", "levantado", "anulado"]),
        ),
      )
      .limit(1);
    if (doc?.issuedAt) {
      const { fullName, issuedAt, status, annulledAt, ...rest } = doc;
      const valid = status !== "anulado";
      return { result: "document", document: { ...rest, issuedAt, holder: maskHolderName(fullName), valid, annulledAt: valid ? null : annulledAt } };
    }
    await recordFailure(keys, now);
    return { result: "unknown" };
  }
  const { fullName, status, ...rest } = row;
  return { result: "found", receipt: { ...rest, holder: maskHolderName(fullName), valid: status === "valida" } };
}
