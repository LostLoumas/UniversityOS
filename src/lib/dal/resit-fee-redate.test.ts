import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays } from "@/lib/attendance";
import { formatDate, formatKz, todayInLuanda } from "@/lib/locale";
import { openResitSheet } from "./grade-workflow";
import { deleteExam, saveExam } from "./timetable";

/**
 * The resit fees still owed follow their exam when it is set, moved or
 * cancelled in Horários, on the seeded demo university's Estatística (EI106,
 * six students failed): due the day before the exam, or a week after they
 * were charged if that is sooner, never moved into the past, and each
 * student told with the exam's own notice.
 */

let secretaria: Viewer;
let offeringId: string;
let recursoId: string;
const today = todayInLuanda();
const week = addDays(today, 7);

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

/** The first day from `from` on that isn't a day without lessons. */
async function openDay(from: string) {
  const db = await getDb();
  let day = from;
  for (let i = 0; i < 30; i++, day = addDays(day, 1)) {
    const breaks = await db
      .select()
      .from(schema.teachingBreaks)
      .where(and(lte(schema.teachingBreaks.startsOn, day), gte(schema.teachingBreaks.endsOn, day)));
    if (!breaks.length) return day;
  }
  throw new Error("No open day");
}

/** The recurso's charges, with whose they are. */
async function fees() {
  const db = await getDb();
  return db
    .select({ invoice: schema.invoices, userId: schema.students.userId })
    .from(schema.recursoFees)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.recursoFees.invoiceId))
    .innerJoin(schema.students, eq(schema.students.id, schema.recursoFees.studentId))
    .where(eq(schema.recursoFees.gradeSheetId, recursoId))
    .orderBy(schema.invoices.reference);
}

async function redatedLog(invoiceIds: string[]) {
  const db = await getDb();
  return db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, "factura.prazo_alterado"), inArray(schema.auditLog.entityId, invoiceIds)));
}

async function notesOf(userId: string) {
  const db = await getDb();
  return db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId));
}

async function recursoExamId() {
  const db = await getDb();
  const [exam] = await db
    .select({ id: schema.examSessions.id })
    .from(schema.examSessions)
    .where(and(eq(schema.examSessions.offeringId, offeringId), eq(schema.examSessions.epoch, "recurso")));
  return exam?.id;
}

const recursoExam = (date: string) => ({ kind: "exame" as const, epoch: "recurso" as const, date, time: "15:00", duration: "120", roomId: "" });

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  const db = await getDb();
  const [sheet] = await db
    .select({ id: schema.gradeSheets.id, offeringId: schema.gradeSheets.offeringId })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, "EI106"), eq(schema.gradeSheets.epoch, "normal")));
  offeringId = sheet.offeringId;
  // Opened without an exam: every fee is due in a week.
  recursoId = await openResitSheet(secretaria, sheet.id, "recurso");
});

describe("resit fees following their exam", () => {
  let paidId: string;
  let remindedId: string;
  let examDay: string;

  it("are due the day before an exam set later, told with the exam; a paid one is left alone", async () => {
    const before = await fees();
    expect(before.length).toBeGreaterThan(2);
    expect(before.every((f) => f.invoice.dueDate === week)).toBe(true);
    const db = await getDb();
    paidId = before[0].invoice.id;
    remindedId = before[1].invoice.id;
    await db.update(schema.invoices).set({ status: "paga" }).where(eq(schema.invoices.id, paidId));
    await db.update(schema.invoices).set({ reminderSentAt: new Date() }).where(eq(schema.invoices.id, remindedId));

    examDay = await openDay(addDays(today, 3));
    expect(addDays(examDay, -1) < week).toBe(true);
    const saved = await saveExam(secretaria, null, offeringId, recursoExam(examDay));

    const after = await fees();
    expect(saved.feesMoved).toBe(after.length - 1);
    const eve = addDays(examDay, -1);
    for (const f of after) expect(f.invoice.dueDate).toBe(f.invoice.id === paidId ? week : eve);
    expect(await redatedLog(after.map((f) => f.invoice.id))).toHaveLength(after.length - 1);
    expect(await redatedLog([paidId])).toEqual([]);

    // One notice for the exam, saying the fee's new date.
    const owed = after[1];
    const notes = (await notesOf(owed.userId)).filter((n) => n.title === "Exame de Estatística marcado");
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain(`A taxa de recurso (referência ${owed.invoice.reference}, ${formatKz(owed.invoice.amountCents)}) passa a ser paga na Tesouraria até ${formatDate(eve)} (era ${formatDate(week)}).`);
    expect((await notesOf(after[0].userId)).find((n) => n.title === "Exame de Estatística marcado")!.body).not.toContain("taxa");
    // Reminded before a date now sooner: not reminded again.
    expect(after[1].invoice.reminderSentAt).not.toBeNull();
  });

  it("go back to a week from the charge when the exam moves later, and are reminded again", async () => {
    await saveExam(secretaria, (await recursoExamId())!, offeringId, recursoExam(await openDay(addDays(today, 12))));
    const after = await fees();
    for (const f of after) expect(f.invoice.dueDate).toBe(week);
    expect(after.find((f) => f.invoice.id === remindedId)!.invoice.reminderSentAt).toBeNull();
    const [log] = (await redatedLog([remindedId])).filter((l) => l.summary.includes(`para ${formatDate(week)}`));
    expect(log.summary).toMatch(/^Mudou o prazo da cobrança R\d+[0-9A-F]{6} \(Exame de recurso — Estatística \(EI1-M1\), [\d\s,]+Kz\) de \d\d\/\d\d\/\d{4} para \d\d\/\d\d\/\d{4}: Exame de Estatística passou para /);
    const owed = after.find((f) => f.invoice.id === remindedId)!;
    expect((await notesOf(owed.userId)).find((n) => n.title === "Exame de Estatística: nova data")!.body).toContain(`até ${formatDate(week)} (era ${formatDate(addDays(examDay, -1))})`);
  });

  it("aren't moved into the past: an overdue one stays, one due before an exam tomorrow is due today", async () => {
    const db = await getDb();
    const [overdue, soon] = (await fees()).filter((f) => f.invoice.id !== paidId);
    // Charged ten days ago, due three days ago.
    await db
      .update(schema.invoices)
      .set({ createdAt: new Date(Date.now() - 10 * 86_400_000), dueDate: addDays(today, -3) })
      .where(eq(schema.invoices.id, overdue.invoice.id));
    const tomorrow = addDays(today, 1);
    const open = await openDay(tomorrow);
    await saveExam(secretaria, (await recursoExamId())!, offeringId, recursoExam(open));
    const after = await fees();
    expect(after.find((f) => f.invoice.id === overdue.invoice.id)!.invoice.dueDate).toBe(addDays(today, -3));
    expect(after.find((f) => f.invoice.id === soon.invoice.id)!.invoice.dueDate).toBe(addDays(open, -1));
    if (open === tomorrow) expect(addDays(open, -1)).toBe(today);
  });

  it("are due a week from their charge again when the exam is cancelled", async () => {
    const { feesMoved } = await deleteExam(secretaria, (await recursoExamId())!);
    expect(feesMoved).toBeGreaterThan(0);
    const after = await fees();
    for (const f of after) {
      if (f.invoice.id === paidId) continue;
      expect(f.invoice.dueDate).toBe(f.invoice.createdAt < new Date(Date.now() - 86_400_000) ? addDays(today, -3) : week);
    }
    // The one due today (the exam was tomorrow) is due in a week again.
    const owed = after.find((f) => f.invoice.id !== paidId && f.invoice.id !== remindedId)!;
    expect(owed.invoice.dueDate).toBe(week);
    expect((await notesOf(owed.userId)).find((n) => n.title === "Exame de Estatística: desmarcado")!.body).toMatch(/A taxa de recurso .* até \d\d\/\d\d\/\d{4} \(era /);
  });
});
