import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { addDays, applyFeeRules, lateFeeCents } from "./fees";

/** Against the seeded demo university: propinas due on the 10th, Nov 2026 onwards unpaid. */

async function setup() {
  const db = await getDb();
  const [inst] = await db.select().from(schema.institutions);
  const [student] = await db.select().from(schema.students).limit(1);
  const setSettings = async (patch: Partial<typeof inst.settings>) => {
    const [now] = await db.select({ settings: schema.institutions.settings }).from(schema.institutions).where(eq(schema.institutions.id, inst.id));
    await db.update(schema.institutions).set({ settings: { ...now.settings, ...patch } }).where(eq(schema.institutions.id, inst.id));
  };
  return { db, inst, student, setSettings };
}

describe("fee rule helpers", () => {
  it("adds days across months and rounds fees to whole kwanzas", () => {
    expect(addDays("2026-11-28", 5)).toBe("2026-12-03");
    expect(lateFeeCents(25_000_00, 10)).toBe(2_500_00);
    expect(lateFeeCents(33_333_33, 2.5)).toBe(833_00);
  });
});

describe("payment reminders and late fees", () => {
  it("reminds once per payment, within the window only", async () => {
    const { db, inst, student, setSettings } = await setup();
    await setSettings({ paymentReminderDays: 7, lateFeePercent: 0, lateFeeFrom: null });
    // 03/12: December's propina (due 10/12) is 7 days away; January's is not.
    const first = await applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-03" });
    expect(first).toEqual({ reminders: 1, lateFees: 0 });
    expect(await applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-04" })).toEqual({ reminders: 0, lateFees: 0 });

    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, student.userId), eq(schema.notifications.title, "Pagamento a vencer")));
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toMatch(/Dezembro 2026.*10\/12\/2026/);
  });

  it("fines a late propina once, and only those due after the start date", async () => {
    const { db, inst, student, setSettings } = await setup();
    await setSettings({ paymentReminderDays: 0, lateFeePercent: 10, lateFeeFrom: "2026-12-01" });
    // 11/12: December (due 10/12) is fined; November (due 10/11) is late too, but before the start date.
    expect(await applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-11" })).toEqual({ reminders: 0, lateFees: 1 });

    await setSettings({ lateFeeFrom: "2026-10-01" });
    // Twice in parallel, as two page loads would: November is fined once, December not again.
    const runs = await Promise.all([
      applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-11" }),
      applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-11" }),
    ]);
    expect(runs[0].lateFees + runs[1].lateFees).toBe(1);
    expect(await applyFeeRules(inst.id, { studentId: student.id, today: "2026-12-20" })).toEqual({ reminders: 0, lateFees: 0 });

    const fines = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.studentId, student.id), eq(schema.invoices.kind, "multa")));
    expect(fines).toHaveLength(2);
    const [propina] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, fines[0].penaltyForId!));
    expect(fines[0].amountCents).toBe(propina.amountCents / 10);
    expect(fines[0].reference).toBe(`MT${propina.reference}`);

    // A fine is never fined, and turning the rule off stops new fines.
    await setSettings({ lateFeePercent: 0 });
    expect(await applyFeeRules(inst.id, { today: "2027-02-01" })).toEqual({ reminders: 0, lateFees: 0 });
  });
});
