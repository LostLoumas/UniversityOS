import { describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { formatKz } from "@/lib/locale";
import { addDays, applyFeeRules, lateFeeCents } from "./fees";
import { cancelInvoice, recordPayment } from "./finance";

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

  it("leave alone a student whose matrícula is suspended, annulled or concluded", async () => {
    const { db, inst, setSettings } = await setup();
    const [other] = await db.select().from(schema.students).limit(2).offset(1);
    await setSettings({ paymentReminderDays: 30, lateFeePercent: 10, lateFeeFrom: "2026-10-01" });
    for (const status of ["suspenso", "anulado", "concluido"] as const) {
      await db.update(schema.students).set({ status }).where(eq(schema.students.id, other.id));
      expect(await applyFeeRules(inst.id, { studentId: other.id, today: "2026-12-11" })).toEqual({ reminders: 0, lateFees: 0 });
    }
    await db.update(schema.students).set({ status: "matriculado" }).where(eq(schema.students.id, other.id));
    const back = await applyFeeRules(inst.id, { studentId: other.id, today: "2026-12-11" });
    expect(back.lateFees).toBeGreaterThan(0);
    await setSettings({ paymentReminderDays: 0, lateFeePercent: 0, lateFeeFrom: null });
  });

  it("follow what the Tesouraria records: nothing for a paid or cancelled charge, the rest for a partly paid one", async () => {
    const { db, inst, setSettings } = await setup();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "tesouraria@unipalanca.test"));
    const head = { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants } as Viewer;
    const [student] = await db
      .select({ id: schema.students.id, userId: schema.students.userId, tenantId: schema.students.tenantId })
      .from(schema.students)
      .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
      .where(eq(schema.users.email, "estudante@unipalanca.test"));

    const charge = async (name: string) =>
      (
        await db
          .insert(schema.invoices)
          .values({
            tenantId: student.tenantId,
            studentId: student.id,
            kind: "propina",
            description: `Propina de ${name}`,
            reference: `PREGRA-${name.toUpperCase()}`,
            amountCents: 48_500_00,
            dueDate: "2027-03-10",
          })
          .returning()
      )[0];
    const paid = await charge("teste paga");
    const partly = await charge("teste parcial");
    const cancelled = await charge("teste anulada");

    const counter = new Date("2027-03-05T10:00:00+01:00");
    await recordPayment(head, { invoiceId: paid.id, amountCents: 48_500_00, method: "numerario" }, counter);
    await recordPayment(head, { invoiceId: partly.id, amountCents: 20_000_00, method: "numerario" }, counter);
    await cancelInvoice(head, cancelled.id, "Estudante com bolsa integral", counter);

    await setSettings({ paymentReminderDays: 7, lateFeePercent: 10, lateFeeFrom: "2027-03-01" });
    await applyFeeRules(inst.id, { studentId: student.id, today: "2027-03-05" });
    const reminders = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, student.userId), eq(schema.notifications.title, "Pagamento a vencer")));
    const about = (i: { description: string }) => reminders.filter((r) => r.body.startsWith(`${i.description}:`));
    expect(about(paid)).toEqual([]);
    expect(about(cancelled)).toEqual([]);
    expect(about(partly)).toHaveLength(1);
    expect(about(partly)[0].body).toContain(formatKz(28_500_00));

    await applyFeeRules(inst.id, { studentId: student.id, today: "2027-03-11" });
    const fines = await db
      .select()
      .from(schema.invoices)
      .where(inArray(schema.invoices.penaltyForId, [paid.id, partly.id, cancelled.id]));
    expect(fines.map((f) => [f.penaltyForId, f.amountCents])).toEqual([[partly.id, 2_850_00]]);
  });
});
