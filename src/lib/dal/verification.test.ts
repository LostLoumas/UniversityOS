import { beforeEach, describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { DEMO_ACCOUNTS } from "@/db/seed";
import { formatVerificationCode } from "@/lib/finance";
import { LIMITS } from "./throttle";
import { checkVerificationCode } from "./verification";

/** The public receipt check at /verificar, against the seeded demo university. */

const NOW = new Date("2026-12-04T10:00:00+01:00");
let n = 0;
let ip = "";

/** The demo student's most recent receipt. */
async function demoPayment() {
  const db = await getDb();
  const [row] = await db
    .select({ payment: schema.payments, invoice: schema.invoices })
    .from(schema.payments)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.payments.invoiceId))
    .innerJoin(schema.students, eq(schema.students.id, schema.payments.studentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.users.email, DEMO_ACCOUNTS[0].email))
    .orderBy(desc(schema.payments.paidAt))
    .limit(1);
  return row;
}

beforeEach(async () => {
  ip = `198.51.100.${++n}`;
  const db = await getDb();
  await db.delete(schema.authAttempts);
});

describe("receipt verification", () => {
  it("confirms a receipt from its code, however it is typed", async () => {
    const { payment, invoice } = await demoPayment();
    const printed = formatVerificationCode(payment.verificationCode);
    for (const typed of [printed, printed.toLowerCase(), ` ${printed.replace(/-/g, " ")} `, payment.verificationCode]) {
      const check = await checkVerificationCode(typed, ip, NOW);
      expect(check.result).toBe("found");
      if (check.result !== "found") continue;
      expect(check.receipt).toMatchObject({
        institution: "Universidade Palanca",
        receiptNumber: payment.receiptNumber,
        amountCents: payment.amountCents,
        description: invoice.description,
        valid: true,
        reversedAt: null,
      });
      expect(check.receipt.paidAt.getTime()).toBe(payment.paidAt.getTime());
    }
  });

  it("shows nothing personal beyond a first name and initials", async () => {
    const { payment } = await demoPayment();
    const check = await checkVerificationCode(payment.verificationCode, ip, NOW);
    if (check.result !== "found") throw new Error(check.result);
    expect(Object.keys(check.receipt).sort()).toEqual(
      ["amountCents", "description", "holder", "institution", "nif", "paidAt", "receiptNumber", "reversedAt", "valid"].sort(),
    );
    expect(check.receipt.holder).toBe("Edvânia M. S.");
  });

  it("says when a receipt was reversed", async () => {
    const db = await getDb();
    const { payment } = await demoPayment();
    const [someone] = await db.select().from(schema.users).where(eq(schema.users.email, "admin@unipalanca.test"));
    const reversedAt = new Date("2026-12-03T15:00:00+01:00");
    await db
      .update(schema.payments)
      .set({ status: "anulada", reversedAt, reversedBy: someone.id, reversalReason: "Teste" })
      .where(eq(schema.payments.id, payment.id));
    try {
      const check = await checkVerificationCode(payment.verificationCode, ip, NOW);
      if (check.result !== "found") throw new Error(check.result);
      expect(check.receipt.valid).toBe(false);
      expect(check.receipt.reversedAt?.getTime()).toBe(reversedAt.getTime());
      // The reason may name the student or a mistake: it stays inside the university.
      expect(JSON.stringify(check.receipt)).not.toContain("Teste");
    } finally {
      await db
        .update(schema.payments)
        .set({ status: "valida", reversedAt: null, reversedBy: null, reversalReason: null })
        .where(eq(schema.payments.id, payment.id));
    }
  });

  it("tells a malformed code from an unknown one, and charges only the unknown", async () => {
    expect((await checkVerificationCode("ABC", ip, NOW)).result).toBe("invalid");
    expect((await checkVerificationCode("ZZZZ-ZZZZ-ZZZZ-ZZZZ", ip, NOW)).result).toBe("invalid");
    expect((await checkVerificationCode("0000-0000-0000-0000", ip, NOW)).result).toBe("unknown");
    const db = await getDb();
    expect(await db.select().from(schema.authAttempts)).toHaveLength(1);
  });

  it(`blocks an address after ${LIMITS.verifyIp} unknown codes, even for a real one, but not other addresses`, async () => {
    const { payment } = await demoPayment();
    for (let i = 0; i < LIMITS.verifyIp; i++) {
      const unknown = `${String(i).padStart(4, "0")}-0000-0000-0000`;
      expect((await checkVerificationCode(unknown, ip, NOW)).result).toBe("unknown");
    }
    const blocked = await checkVerificationCode(payment.verificationCode, ip, NOW);
    expect(blocked).toEqual({ result: "blocked", minutes: 15 });
    for (let i = 0; i < 50; i++) expect((await checkVerificationCode("ABCD", ip, NOW)).result).toBe("invalid");

    expect((await checkVerificationCode(payment.verificationCode, "203.0.113.9", NOW)).result).toBe("found");
    // The window passes.
    const later = new Date(NOW.getTime() + 16 * 60_000);
    expect((await checkVerificationCode(payment.verificationCode, ip, later)).result).toBe("found");
  });

  it("does not count valid lookups", async () => {
    const { payment } = await demoPayment();
    for (let i = 0; i < LIMITS.verifyIp + 5; i++) expect((await checkVerificationCode(payment.verificationCode, ip, NOW)).result).toBe("found");
  });
});
