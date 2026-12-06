import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, gte, like, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays } from "@/lib/attendance";
import { formatDate, todayInLuanda } from "@/lib/locale";
import { getResitOptions, openResitSheet, WorkflowError } from "./grade-workflow";
import { saveExam, TimetableError } from "./timetable";

/**
 * Setting the resit's exam as its pauta opens, on the seeded demo
 * university's Estatística (EI106, 1.º ano, published, six students failed;
 * Isabel Cassoma teaches it): checked like any exam in Horários before
 * anything is written, told to the students with their admission, and the
 * fee falls due the day before it.
 */

let secretaria: Viewer;
let normalId: string;
let offeringId: string;
let examDay: string;
let roomId: string;
let roomName: string;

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

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  const db = await getDb();
  const [sheet] = await db
    .select({ id: schema.gradeSheets.id, offeringId: schema.gradeSheets.offeringId })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, "EI106"), eq(schema.gradeSheets.epoch, "normal")));
  normalId = sheet.id;
  offeringId = sheet.offeringId;
  examDay = await openDay(addDays(todayInLuanda(), 4));
  const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.active, true)).orderBy(desc(schema.rooms.capacity));
  roomId = room.id;
  roomName = room.name;
});

const exam = (o: Partial<{ date: string; time: string; duration: string; roomId: string }> = {}) => ({
  date: examDay,
  time: "15:00",
  duration: "120",
  roomId,
  ...o,
});

describe("the exam set when a resit opens", () => {
  it("is offered to whoever keeps the timetable, and refused to anyone else", async () => {
    const options = (await getResitOptions(secretaria, normalId))!;
    expect(options).toMatchObject({ canSetExam: true, recurso: { sheet: null, examAt: null }, especial: { sheet: null, examAt: null } });

    // A docente granted pautas.validar alone may open the recurso, not set its exam.
    const reviewer = { ...(await viewerFor("docente@unipalanca.test")), grants: ["pautas.validar" as const] };
    expect((await getResitOptions(reviewer, normalId))!.canSetExam).toBe(false);
    await expect(openResitSheet(reviewer, normalId, "recurso", [], exam())).rejects.toThrow(/Sem permissão para marcar exames/);
  });

  it("is checked before anything is written", async () => {
    await expect(openResitSheet(secretaria, normalId, "recurso", [], exam({ time: "23:00" }))).rejects.toThrow(TimetableError);
    await expect(openResitSheet(secretaria, normalId, "recurso", [], exam({ date: addDays(todayInLuanda(), -2) }))).rejects.toThrow(TimetableError);
    await expect(openResitSheet(secretaria, normalId, "recurso", [], exam({ roomId: "not-a-room" }))).rejects.toThrow(TimetableError);
    expect((await getResitOptions(secretaria, normalId))!.recurso.sheet).toBeNull();
  });

  it("opens the recurso with its exam: in the timetable, in the students' notice, and the fee due the day before", async () => {
    const recursoId = await openResitSheet(secretaria, normalId, "recurso", [], exam());
    const db = await getDb();
    const [session] = await db
      .select()
      .from(schema.examSessions)
      .where(and(eq(schema.examSessions.offeringId, offeringId), eq(schema.examSessions.epoch, "recurso")));
    expect(session).toMatchObject({ kind: "exame", durationMinutes: 120, roomId });
    expect(session.startsAt).toEqual(new Date(`${examDay}T15:00:00+01:00`));
    expect((await getResitOptions(secretaria, normalId))!.recurso.examAt).toEqual(session.startsAt);

    const when = `${formatDate(examDay)}, das 15:00 às 17:00, ${roomName}`;
    const admitted = await db
      .select({ userId: schema.students.userId, dueDate: schema.invoices.dueDate })
      .from(schema.recursoFees)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.recursoFees.invoiceId))
      .innerJoin(schema.students, eq(schema.students.id, schema.recursoFees.studentId))
      .where(eq(schema.recursoFees.gradeSheetId, recursoId));
    expect(admitted.length).toBeGreaterThan(0);
    const due = addDays(examDay, -1) < addDays(todayInLuanda(), 7) ? addDays(examDay, -1) : addDays(todayInLuanda(), 7);
    for (const a of admitted) {
      expect(a.dueDate).toBe(due);
      const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, a.userId));
      const admission = notes.find((n) => n.title === "Admitido(a) à época de recurso: Estatística")!;
      expect(admission.body).toContain(`Exame: ${when}.`);
      // One notice, not a second one for the exam.
      expect(notes.filter((n) => n.title.startsWith("Exame de Estatística"))).toEqual([]);
    }
    // The docente hears both.
    const [cassoma] = await db.select().from(schema.users).where(like(schema.users.fullName, "Isabel Cassoma"));
    const docente = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, cassoma.id));
    expect(docente.find((n) => n.title === "Pauta da época de recurso aberta: Estatística")!.body).toContain(`Exame: ${when}.`);
    expect(docente.some((n) => n.title === "Exame de Estatística marcado")).toBe(true);

    const [opened] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, recursoId)));
    expect(opened.summary).toContain(`; exame a ${when}`);
  });

  it("isn't asked for again when the exam is already in Horários", async () => {
    await saveExam(secretaria, null, offeringId, { kind: "exame", epoch: "especial", date: addDays(examDay, 1), time: "17:00", duration: "90", roomId: "" });
    const options = (await getResitOptions(secretaria, normalId))!;
    expect(options.especial.examAt).not.toBeNull();
    const pick = options.especial.candidates[0];
    const chosen = [{ studentId: pick.studentId, reason: "finalista", note: "" }];
    await expect(openResitSheet(secretaria, normalId, "especial", chosen, exam({ date: addDays(examDay, 2) }))).rejects.toThrow(WorkflowError);
    await expect(openResitSheet(secretaria, normalId, "especial", chosen)).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });
});
