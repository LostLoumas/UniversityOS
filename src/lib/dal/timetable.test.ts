import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { deleteExam, deleteSlot, getGroupTimetable, listSemesters, listTimetableGroups, saveExam, saveSlot } from "./timetable";

/**
 * Timetables and the exam calendar against the seeded demo university: the
 * second-year turma EI2-M1 has a full week; the first-year intake turmas
 * have disciplines and no timetable yet.
 */

let secretaria: Viewer;
let lecturer: Viewer;
let student: Viewer;
let semesterId: string;
type Group = Awaited<ReturnType<typeof listTimetableGroups>>[number];
let second: Group; // the turma with the seeded timetable
let intake: Group;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const slot = (o: Partial<Record<"weekday" | "startsAt" | "endsAt" | "room" | "kind", string>> = {}) => ({
  weekday: "1",
  startsAt: "08:00",
  endsAt: "09:30",
  room: "",
  kind: "teorica",
  ...o,
});

async function noticesFor(userId: string) {
  const db = await getDb();
  return db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "academico")));
}

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("docente@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const semesters = await listSemesters(secretaria);
  semesterId = semesters.find((x) => x.isCurrent)!.id;
  const groups = await listTimetableGroups(secretaria, semesterId);
  second = groups.find((g) => g.slots > 0)!;
  intake = groups.find((g) => g.slots === 0 && g.disciplines > 0)!;
});

describe("timetables", () => {
  it("are for the Secretaria only", async () => {
    await expect(listSemesters(lecturer)).rejects.toThrow(/permissão/);
    await expect(saveSlot(student, null, "x", slot())).rejects.toThrow(/permissão/);
  });

  it("summarise each turma and show its week", async () => {
    expect(second).toMatchObject({ code: "EI2-M1", disciplines: 5, slots: 10, withoutSlots: 0 });
    expect(intake.withoutSlots).toBe(intake.disciplines);
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    expect(t.slots).toHaveLength(10);
    expect(t.slots[0]).toMatchObject({ weekday: 1, startsAt: "08:00", endsAt: "09:30" });
    // The seed's roll calls were taken in each discipline's first slot.
    expect(t.slots.filter((x) => x.lessons > 0)).toHaveLength(5);
    expect(t.exams.length).toBeGreaterThan(0);
  });

  it("refuses lessons that clash with the turma, the room or the docente", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const monday = t.slots.find((x) => x.weekday === 1 && x.startsAt === "08:00")!; // Sala B-12
    const other = t.offerings.find((o) => o.id !== monday.offeringId)!;
    await expect(saveSlot(secretaria, null, other.id, slot({ startsAt: "08:30", endsAt: "10:00" }))).rejects.toThrow(
      /A turma EI2-M1 já tem .* segunda das 08:00 às 09:30/,
    );

    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    const [a, b] = first.offerings;
    await expect(saveSlot(secretaria, null, a.id, slot({ room: "sala  b-12" }))).rejects.toThrow(/A sala Sala B-12 está ocupada/);

    // The docente of the Monday 08:00 lesson also teaches b: a clash wherever b is held.
    const db = await getDb();
    const [{ lecturerId }] = await db.select({ lecturerId: schema.offerings.lecturerId }).from(schema.offerings).where(eq(schema.offerings.id, monday.offeringId));
    await db.update(schema.offerings).set({ lecturerId }).where(eq(schema.offerings.id, b.id));
    await expect(saveSlot(secretaria, null, b.id, slot({ startsAt: "09:00", endsAt: "10:00", room: "Sala C-1" }))).rejects.toThrow(/O docente já dá/);

    // Touching the end of another lesson is fine.
    await saveSlot(secretaria, null, a.id, slot({ startsAt: "09:30", endsAt: "11:00", room: "Sala B-12" }));
    expect((await getGroupTimetable(secretaria, intake.id, semesterId))!.slots).toHaveLength(1);
  });

  it("changes and deletes lessons, but keeps slots with recorded lessons", async () => {
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    const mine = first.slots[0];
    await saveSlot(secretaria, mine.id, mine.offeringId, slot({ weekday: "3", startsAt: "14:00", endsAt: "15:30", kind: "pratica", room: "Lab. 3" }));
    const moved = (await getGroupTimetable(secretaria, intake.id, semesterId))!.slots[0];
    expect(moved).toMatchObject({ id: mine.id, weekday: 3, startsAt: "14:00", kind: "pratica", room: "Lab. 3" });
    // A slot belongs to its discipline: it can't be moved to another through the form.
    await expect(saveSlot(secretaria, mine.id, first.offerings[1].id, slot())).rejects.toThrow(/não encontrada/);

    const busy = (await getGroupTimetable(secretaria, second.id, semesterId))!.slots.find((x) => x.lessons > 0)!;
    await expect(deleteSlot(secretaria, busy.id)).rejects.toThrow(/não pode ser apagado/);
    await deleteSlot(secretaria, mine.id);
    expect((await getGroupTimetable(secretaria, intake.id, semesterId))!.slots).toHaveLength(0);

    const db = await getDb();
    const log = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.entityId, intake.id));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["horario.criado", "horario.alterado", "horario.removido"]));
  });

  it("stays within the âmbito", async () => {
    const db = await getDb();
    const [elsewhere] = await db.insert(schema.faculties).values({ tenantId: secretaria.tenantId, code: "FHX", name: "Faculdade de Humanidades" }).returning();
    const scoped = { ...secretaria, scopeFacultyId: elsewhere.id };
    expect(await listTimetableGroups(scoped, semesterId)).toHaveLength(0);
    expect(await getGroupTimetable(scoped, second.id, semesterId)).toBeNull();
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    await expect(saveSlot(scoped, null, t.offerings[0].id, slot({ weekday: "6" }))).rejects.toThrow(/âmbito/);
  });
});

describe("tests and exams", () => {
  const exam = (o: Partial<Record<"kind" | "epoch" | "date" | "time" | "duration" | "room", string>> = {}) => ({
    kind: "frequencia",
    epoch: "normal",
    date: "2030-01-14",
    time: "09:00",
    duration: "120",
    room: "Sala B-14",
    ...o,
  });

  it("refuses a test that clashes with the turma's or the room's", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const seeded = t.exams[0]; // Matemática Discreta, 11/12/2026 09:00, Anfiteatro A
    const other = t.offerings.find((o) => o.id !== seeded.offeringId)!;
    await expect(saveExam(secretaria, null, other.id, exam({ date: seeded.date, time: "10:00", room: "Sala C-1" }))).rejects.toThrow(
      /A turma EI2-M1 já tem prova de/,
    );
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    await expect(saveExam(secretaria, null, first.offerings[0].id, exam({ date: seeded.date, time: "10:30", room: "anfiteatro a" }))).rejects.toThrow(
      /A sala Anfiteatro A já está reservada/,
    );
    await expect(saveExam(secretaria, null, other.id, exam({ date: "30/02/2030" }))).rejects.toThrow(/Corrija/);
  });

  it("sets, moves and cancels a test, telling the students and the docente each time", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const off = t.offerings.find((o) => o.code === "EI204")!; // the demo docente's Matemática Discreta
    const before = (await noticesFor(student.userId)).length;

    await saveExam(secretaria, null, off.id, exam());
    let notes = await noticesFor(student.userId);
    expect(notes.length).toBe(before + 1);
    expect(notes.at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta marcada" });
    expect(notes.at(-1)!.body).toMatch(/^14\/01\/2030, das 09:00 às 11:00, Sala B-14/);
    expect((await noticesFor(lecturer.userId)).some((n) => n.title === "Prova de frequência de Matemática Discreta marcada")).toBe(true);

    const set = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.date === "2030-01-14")!;
    expect(set).toMatchObject({ kind: "frequencia", time: "09:00", durationMinutes: 120 });

    // Saving without changes tells nobody.
    await saveExam(secretaria, set.id, off.id, exam());
    expect((await noticesFor(student.userId)).length).toBe(before + 1);

    await saveExam(secretaria, set.id, off.id, exam({ kind: "exame", date: "15/01/2030", time: "14:00" }));
    notes = await noticesFor(student.userId);
    expect(notes.at(-1)).toMatchObject({ title: "Exame de Matemática Discreta: nova data" });
    expect(notes.at(-1)!.body).toMatch(/Passou para 15\/01\/2030, das 14:00 às 16:00, Sala B-14 \(era 14\/01\/2030/);

    await deleteExam(secretaria, set.id);
    notes = await noticesFor(student.userId);
    expect(notes.at(-1)).toMatchObject({ title: "Exame de Matemática Discreta: desmarcado" });
    expect((await getGroupTimetable(secretaria, second.id, semesterId))!.exams.some((e) => e.id === set.id)).toBe(false);
  });
});
