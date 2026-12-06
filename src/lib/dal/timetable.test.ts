import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  addUnavailability,
  deleteExam,
  deleteRoom,
  deleteSlot,
  getGroupTimetable,
  getTeachingTimetable,
  listInvigilatorChoices,
  listLecturerAvailability,
  listMyInvigilations,
  listRooms,
  listSemesters,
  listTimetableGroups,
  liveSemesters,
  notifyOutgrownRooms,
  removeUnavailability,
  roomSettings,
  saveExam,
  saveRoom,
  saveSlot,
  setRoomActive,
} from "./timetable";

/**
 * Timetables, rooms, docentes' availability and the exam calendar against the
 * seeded demo university: the second-year turma EI2-M1 has a full week; the
 * first-year intake turmas have disciplines and no timetable yet. The demo
 * docente (Mateus Kiala) can't teach on Friday afternoons.
 */

let secretaria: Viewer;
let lecturer: Viewer;
let otherLecturer: Viewer;
let student: Viewer;
let semesterId: string;
type Group = Awaited<ReturnType<typeof listTimetableGroups>>[number];
let second: Group; // the turma with the seeded timetable
let intake: Group;
const rooms = new Map<string, string>(); // name → id

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const room = (name: string) => rooms.get(name)!;

const slot = (o: Partial<Record<"weekday" | "startsAt" | "endsAt" | "roomId" | "kind", string>> = {}) => ({
  weekday: "1",
  startsAt: "08:00",
  endsAt: "09:30",
  roomId: "",
  kind: "teorica",
  ...o,
});

const period = (o: Partial<Record<"weekday" | "startsAt" | "endsAt" | "note" | "semesterId" | "onDate", string>> = {}) => ({
  weekday: "2",
  startsAt: "14:00",
  endsAt: "18:00",
  note: "",
  semesterId: "",
  onDate: "",
  ...o,
});

const newRoom = (o: Partial<Record<"name" | "capacity" | "kind" | "building" | "facultyId", string>> & { equipment?: string[] } = {}) => ({
  name: "Sala X-1",
  capacity: "20",
  kind: "sala",
  building: "",
  facultyId: "",
  equipment: [] as string[],
  ...o,
});

async function noticesFor(userId: string) {
  const db = await getDb();
  return db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "academico")));
}

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("docente@unipalanca.test");
  otherLecturer = await viewerFor("isabel.cassoma@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const semesters = await listSemesters(secretaria);
  semesterId = semesters.find((x) => x.isCurrent)!.id;
  const groups = await listTimetableGroups(secretaria, semesterId);
  second = groups.find((g) => g.slots > 0)!;
  intake = groups.find((g) => g.slots === 0 && g.disciplines > 0)!;
  for (const r of await listRooms(secretaria)) rooms.set(r.name, r.id);
});

describe("timetables", () => {
  it("are for the Secretaria only", async () => {
    await expect(listSemesters(lecturer)).rejects.toThrow(/permissão/);
    await expect(saveSlot(student, null, "x", slot())).rejects.toThrow(/permissão/);
    await expect(listRooms(lecturer)).rejects.toThrow(/permissão/);
  });

  it("summarise each turma and show its week", async () => {
    expect(second).toMatchObject({ code: "EI2-M1", disciplines: 5, slots: 10, withoutSlots: 0 });
    expect(intake.withoutSlots).toBe(intake.disciplines);
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    expect(t.slots).toHaveLength(10);
    expect(t.slots[0]).toMatchObject({ weekday: 1, startsAt: "08:00", endsAt: "09:30", room: "Sala B-12", roomId: room("Sala B-12") });
    expect(t.offerings.every((o) => o.enrolled > 0)).toBe(true);
    expect(t.semester).toMatchObject({ label: expect.any(String) });
    expect(t.institution).toBeTruthy();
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
    await expect(saveSlot(secretaria, null, a.id, slot({ roomId: room("Sala B-12") }))).rejects.toThrow(/A sala Sala B-12 está ocupada/);

    // The docente of the Monday 08:00 lesson also teaches b: a clash wherever b is held.
    const db = await getDb();
    const [{ lecturerId }] = await db.select({ lecturerId: schema.offerings.lecturerId }).from(schema.offerings).where(eq(schema.offerings.id, monday.offeringId));
    await db.update(schema.offerings).set({ lecturerId }).where(eq(schema.offerings.id, b.id));
    await expect(saveSlot(secretaria, null, b.id, slot({ startsAt: "09:00", endsAt: "10:00", roomId: room("Sala D-2") }))).rejects.toThrow(/O docente já dá/);

    // Touching the end of another lesson is fine.
    await saveSlot(secretaria, null, a.id, slot({ startsAt: "09:30", endsAt: "11:00", roomId: room("Sala B-12") }));
    expect((await getGroupTimetable(secretaria, intake.id, semesterId))!.slots).toHaveLength(1);
  });

  it("changes and deletes lessons, but keeps slots with recorded lessons", async () => {
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    const mine = first.slots[0];
    await saveSlot(secretaria, mine.id, mine.offeringId, slot({ weekday: "3", startsAt: "14:00", endsAt: "15:30", kind: "pratica", roomId: room("Lab. Informática 1") }));
    const moved = (await getGroupTimetable(secretaria, intake.id, semesterId))!.slots[0];
    expect(moved).toMatchObject({ id: mine.id, weekday: 3, startsAt: "14:00", kind: "pratica", room: "Lab. Informática 1" });
    // A slot belongs to its discipline: it can't be moved to another through the form.
    await expect(saveSlot(secretaria, mine.id, first.offerings[1].id, slot())).rejects.toThrow(/não encontrada/);

    const busy = (await getGroupTimetable(secretaria, second.id, semesterId))!.slots.find((x) => x.lessons > 0)!;
    await expect(deleteSlot(secretaria, busy.id)).rejects.toThrow(/não pode ser apagado/);
    await deleteSlot(secretaria, mine.id);
    expect((await getGroupTimetable(secretaria, intake.id, semesterId))!.slots).toHaveLength(0);

    const db = await getDb();
    const log = await db.select({ action: schema.auditLog.action, summary: schema.auditLog.summary }).from(schema.auditLog).where(eq(schema.auditLog.entityId, intake.id));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["horario.criado", "horario.alterado", "horario.removido"]));
    expect(log.find((l) => l.action === "horario.alterado")!.summary).toMatch(/Sala B-12 para quarta das 14:00 às 15:30, Lab. Informática 1/);
  });

  it("stays within the âmbito", async () => {
    const db = await getDb();
    const [elsewhere] = await db.insert(schema.faculties).values({ tenantId: secretaria.tenantId, code: "FHX", name: "Faculdade de Humanidades" }).returning();
    const scoped = { ...secretaria, scopeFacultyId: elsewhere.id };
    expect(await listTimetableGroups(scoped, semesterId)).toHaveLength(0);
    expect(await getGroupTimetable(scoped, second.id, semesterId)).toBeNull();
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    await expect(saveSlot(scoped, null, t.offerings[0].id, slot({ weekday: "6" }))).rejects.toThrow(/âmbito/);
    // Someone with an âmbito picks any room, but changes only their own faculty's.
    const listed = await listRooms(scoped);
    expect(listed.length).toBe(rooms.size);
    expect(listed.every((r) => !r.editable)).toBe(true);
    await expect(saveRoom(scoped, room("Sala B-12"), newRoom({ name: "Sala B-12", capacity: "40" }))).rejects.toThrow(/é de toda a universidade/);
    await expect(setRoomActive(scoped, room("Lab. Informática 1"), false)).rejects.toThrow(/é da Faculdade de Engenharia/);
    // A room they add is their faculty's, whatever the form says.
    const theirs = await saveRoom(scoped, null, newRoom({ name: "Sala H-1" }));
    expect((await listRooms(scoped)).find((r) => r.id === theirs)).toMatchObject({ facultyId: elsewhere.id, faculty: "Faculdade de Humanidades", editable: true });
    expect(await roomSettings(scoped)).toMatchObject({ wholeUniversity: false, mayAdd: true, faculties: [{ id: elsewhere.id }] });
    await deleteRoom(scoped, theirs);
    expect(await listLecturerAvailability(scoped)).toHaveLength(0);
  });
});

describe("rooms", () => {
  it("are listed with their seats and what is booked in them", async () => {
    const list = await listRooms(secretaria);
    expect(list.find((r) => r.name === "Sala B-12")).toMatchObject({ capacity: 40, active: true, used: true });
    expect(list.find((r) => r.name === "Sala B-12")!.lessons).toBeGreaterThan(0);
    expect(list.find((r) => r.name === "Sala de Reuniões C-3")).toMatchObject({ capacity: 8, lessons: 0, exams: 0, used: false });
    expect(list.find((r) => r.name === "Lab. Informática 1")).toMatchObject({ kind: "laboratorio", building: "Bloco D", faculty: "Faculdade de Engenharia", editable: true });
    expect(list.every((r) => r.overfull === 0)).toBe(true);
  });

  it("keep their kind, building and faculty; staff limited to a faculty change only its rooms", async () => {
    const settings = await roomSettings(secretaria);
    const fe = settings.faculties.find((f) => f.name === "Faculdade de Engenharia")!;
    expect(settings.wholeUniversity).toBe(true);
    await expect(saveRoom(secretaria, null, newRoom({ kind: "piscina" }))).rejects.toMatchObject({ fieldErrors: { kind: expect.any(String) } });
    await expect(saveRoom(secretaria, null, newRoom({ facultyId: "00000000-0000-4000-8000-000000000000" }))).rejects.toMatchObject({
      fieldErrors: { facultyId: expect.any(String) },
    });
    const id = await saveRoom(secretaria, null, newRoom({ name: "Lab. Redes", kind: "laboratorio", building: " Bloco  D ", facultyId: fe.id }));
    expect((await listRooms(secretaria)).find((r) => r.id === id)).toMatchObject({ kind: "laboratorio", building: "Bloco D", facultyId: fe.id });

    const engineering = { ...secretaria, scopeFacultyId: fe.id };
    expect((await listRooms(engineering)).find((r) => r.id === id)!.editable).toBe(true);
    expect((await listRooms(engineering)).find((r) => r.name === "Sala B-12")!.editable).toBe(false);
    await saveRoom(engineering, id, newRoom({ name: "Lab. Redes", capacity: "18", kind: "laboratorio", building: "Bloco D" }));
    expect((await listRooms(secretaria)).find((r) => r.id === id)).toMatchObject({ capacity: 18, facultyId: fe.id });
    const db = await getDb();
    const log = await db.select({ summary: schema.auditLog.summary }).from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(log.map((l) => l.summary)).toEqual(expect.arrayContaining(["Acrescentou laboratório Lab. Redes (20 lugares)", "Alterou a sala Lab. Redes: lugares 20 → 18"]));
    await deleteRoom(engineering, id);
  });

  it("flag bookings that enrolment has outgrown", async () => {
    // Seats changed behind the timetable's back, as when more students enrol after the room was chosen.
    const db = await getDb();
    await db.update(schema.rooms).set({ capacity: 2 }).where(eq(schema.rooms.id, room("Sala B-14")));
    try {
      const b14 = (await listRooms(secretaria)).find((r) => r.name === "Sala B-14")!;
      expect(b14.overfull).toBeGreaterThan(0);
      expect((await listTimetableGroups(secretaria, semesterId)).find((g) => g.id === second.id)!.overfull).toBe(b14.overfull);
      const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
      const cramped = t.slots.find((x) => x.roomId === room("Sala B-14"))!;
      expect(cramped.roomCapacity).toBe(2);
      expect(cramped.enrolled).toBeGreaterThan(2);
    } finally {
      await db.update(schema.rooms).set({ capacity: 35 }).where(eq(schema.rooms.id, room("Sala B-14")));
    }
  });

  it("are added with a unique name and a number of seats", async () => {
    await expect(saveRoom(secretaria, null, newRoom({ name: "  sala   b-12 ", capacity: "30" }))).rejects.toMatchObject({ fieldErrors: { name: /Já existe/ } });
    await expect(saveRoom(secretaria, null, newRoom({ name: "Sala E-1", capacity: "0" }))).rejects.toMatchObject({ fieldErrors: { capacity: expect.any(String) } });
    const id = await saveRoom(secretaria, null, newRoom({ name: "Sala E-1", capacity: "45" }));
    expect((await listRooms(secretaria)).find((r) => r.id === id)).toMatchObject({ name: "Sala E-1", capacity: 45, used: false });
    await saveRoom(secretaria, id, newRoom({ name: "Sala E-01", capacity: "50" }));
    const db = await getDb();
    const log = await db.select({ action: schema.auditLog.action, summary: schema.auditLog.summary }).from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(log.map((l) => l.summary)).toEqual(
      expect.arrayContaining(["Acrescentou sala de aula Sala E-1 (45 lugares)", "Alterou a sala Sala E-01: nome Sala E-1 → Sala E-01, lugares 45 → 50"]),
    );
    // Never used: may be deleted.
    await deleteRoom(secretaria, id);
    expect((await listRooms(secretaria)).some((r) => r.id === id)).toBe(false);
  });

  it("refuse a turma bigger than the room, and seats cut below a booking", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const off = t.offerings[0];
    const small = await saveRoom(secretaria, null, newRoom({ name: "Gabinete 4", capacity: String(off.enrolled - 1) }));
    await expect(saveSlot(secretaria, null, off.id, slot({ weekday: "6", roomId: small }))).rejects.toThrow(
      new RegExp(`A sala Gabinete 4 tem ${off.enrolled - 1} lugares e ${off.discipline} tem ${off.enrolled} estudantes inscritos`),
    );
    await saveRoom(secretaria, small, newRoom({ name: "Gabinete 4", capacity: String(off.enrolled) }));
    await saveSlot(secretaria, null, off.id, slot({ weekday: "6", roomId: small }));
    await expect(saveRoom(secretaria, small, newRoom({ name: "Gabinete 4", capacity: "2" }))).rejects.toMatchObject({
      fieldErrors: { capacity: `Pelo menos ${off.enrolled} lugares.` },
    });
    // Booked: it can be neither retired nor deleted until the lesson moves.
    await expect(setRoomActive(secretaria, small, false)).rejects.toThrow(/1 aula no horário/);
    await expect(deleteRoom(secretaria, small)).rejects.toThrow(/retire-a em vez de a apagar/);
    const booked = (await getGroupTimetable(secretaria, second.id, semesterId))!.slots.find((x) => x.roomId === small)!;
    await deleteSlot(secretaria, booked.id);
    await setRoomActive(secretaria, small, false);
    await expect(saveSlot(secretaria, null, off.id, slot({ weekday: "6", roomId: small }))).rejects.toMatchObject({ fieldErrors: { roomId: /foi retirada/ } });
    await setRoomActive(secretaria, small, true);
    expect((await listRooms(secretaria)).find((r) => r.id === small)!.active).toBe(true);
  });

  it("carry over the old free-text names (migration)", async () => {
    // Every seeded lesson and exam points at a room of the list.
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    expect(t.slots.every((x) => x.roomId && rooms.has(x.room!))).toBe(true);
    expect(t.exams.every((x) => x.roomId && rooms.has(x.room!))).toBe(true);
  });
});

describe("docentes' availability", () => {
  it("blocks lessons when the docente can't teach", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const kialas = t.offerings.find((o) => o.code === "EI204")!; // Mateus Kiala, who can't teach on Friday afternoons
    await expect(saveSlot(secretaria, null, kialas.id, slot({ weekday: "5", startsAt: "15:00", endsAt: "16:30" }))).rejects.toThrow(
      /Mateus Kiala não está disponível sexta das 14:00 às 18:00 \(Investigação\)/,
    );
    const list = await listLecturerAvailability(secretaria);
    expect(list.find((l) => l.name === "Mateus Kiala")!.periods).toEqual([
      expect.objectContaining({ weekday: 5, startsAt: "14:00", endsAt: "18:00", note: "Investigação", semesterId: null, semester: null }),
    ]);
  });

  it("may hold for one semester only", async () => {
    const cassoma = (await listLecturerAvailability(secretaria)).find((l) => l.name === "Isabel Cassoma")!;
    const live = await liveSemesters(secretaria);
    const next = live.find((x) => !x.isCurrent && x.id !== semesterId)!;
    expect(live.some((x) => x.id === semesterId)).toBe(true);
    const ei205 = (await getGroupTimetable(secretaria, second.id, semesterId))!.offerings.find((o) => o.code === "EI205")!; // Isabel Cassoma's

    // Thursday afternoons, but only next semester: this semester's lessons then are still fine.
    await addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "16:00", endsAt: "18:00", semesterId: next.id }));
    await saveSlot(secretaria, null, ei205.id, slot({ weekday: "4", startsAt: "16:00", endsAt: "17:00" }));
    const lesson = (await getGroupTimetable(secretaria, second.id, semesterId))!.slots.find((x) => x.weekday === 4 && x.startsAt === "16:00")!;
    // Every semester, overlapping it: refused, as is one for this semester over the lesson just set.
    await expect(addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "17:00", endsAt: "19:00" }))).rejects.toThrow(/Já está indicado/);
    await expect(addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "16:00", endsAt: "17:00", semesterId }))).rejects.toThrow(
      /Isabel Cassoma tem aula de/,
    );
    await deleteSlot(secretaria, lesson.id);
    // This semester now: lessons then are refused.
    await addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "16:00", endsAt: "17:00", semesterId }));
    await expect(saveSlot(secretaria, null, ei205.id, slot({ weekday: "4", startsAt: "16:30", endsAt: "17:30" }))).rejects.toThrow(/Isabel Cassoma não está disponível/);

    const periods = (await listLecturerAvailability(secretaria)).find((l) => l.id === cassoma.id)!.periods;
    expect(periods.map((p) => p.semester)).toEqual(expect.arrayContaining([`${next.academicYear}, ${next.label}`]));
    for (const p of periods) await removeUnavailability(secretaria, p.id);
    // Only a semester running or to come.
    const past = (await listSemesters(secretaria)).find((x) => !live.some((l) => l.id === x.id))!;
    await expect(addUnavailability(secretaria, cassoma.id, period({ semesterId: past.id }))).rejects.toMatchObject({ fieldErrors: { semesterId: expect.any(String) } });
  });

  it("are kept by the docente, who can't block a lesson already timetabled", async () => {
    const mine = await getTeachingTimetable(lecturer);
    const lesson = mine.slots[0];
    await expect(addUnavailability(lecturer, null, period({ weekday: String(lesson.weekday), startsAt: lesson.startsAt, endsAt: lesson.endsAt }))).rejects.toThrow(
      /Tem aula de .* Peça à Secretaria que a mude primeiro/,
    );
    await addUnavailability(lecturer, null, period({ weekday: "6", startsAt: "08:00", endsAt: "12:00", note: "Aulas noutra instituição" }));
    await expect(addUnavailability(lecturer, null, period({ weekday: "6", startsAt: "11:00", endsAt: "13:00" }))).rejects.toThrow(/Já está indicado sábado das 08:00 às 12:00/);
    const after = await getTeachingTimetable(lecturer);
    const saturday = after.periods.find((p) => p.weekday === 6)!;
    expect(saturday).toMatchObject({ startsAt: "08:00", endsAt: "12:00", note: "Aulas noutra instituição" });

    // Nobody else's to change: not a student, not another docente.
    await expect(addUnavailability(student, null, period())).rejects.toThrow(/Só um docente/);
    await expect(removeUnavailability(otherLecturer, saturday.id)).rejects.toThrow(/permissão/);
    await removeUnavailability(lecturer, saturday.id);
    expect((await getTeachingTimetable(lecturer)).periods.some((p) => p.id === saturday.id)).toBe(false);

    const db = await getDb();
    const log = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.actorUserId, lecturer.userId));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["indisponibilidade.marcada", "indisponibilidade.removida"]));
  });

  it("are kept by the Secretaria too", async () => {
    const list = await listLecturerAvailability(secretaria);
    const cassoma = list.find((l) => l.name === "Isabel Cassoma")!;
    await addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "16:00", endsAt: "20:00" }));
    const added = (await listLecturerAvailability(secretaria)).find((l) => l.id === cassoma.id)!.periods[0];
    expect(added).toMatchObject({ weekday: 4, startsAt: "16:00", endsAt: "20:00", note: null });
    await removeUnavailability(secretaria, added.id);
    expect((await listLecturerAvailability(secretaria)).find((l) => l.id === cassoma.id)!.periods).toHaveLength(0);
    await expect(addUnavailability(secretaria, "not-an-id", period())).rejects.toThrow(/Escolha o docente/);
  });
});

describe("the docente's timetable", () => {
  it("shows their lessons in every turma, their tests and the times they can't teach", async () => {
    const mine = await getTeachingTimetable(lecturer);
    expect(mine.semester).not.toBeNull();
    expect(mine.slots.length).toBeGreaterThan(0);
    expect(mine.slots.every((x) => x.classCode && x.discipline)).toBe(true);
    expect(mine.exams.every((e) => e.startsAt > new Date())).toBe(true);
    expect(mine.periods.map((p) => p.weekday)).toContain(5);
    await expect(getTeachingTimetable(student)).rejects.toThrow(/Só para docentes/);
  });
});

describe("tests and exams", () => {
  const exam = (o: Partial<Record<"kind" | "epoch" | "date" | "time" | "duration" | "roomId", string>> = {}) => ({
    kind: "frequencia",
    epoch: "normal",
    date: "2030-01-14",
    time: "09:00",
    duration: "120",
    roomId: room("Sala B-14"),
    ...o,
  });

  it("refuses a test that clashes with the turma's or the room's", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const seeded = t.exams[0]; // Matemática Discreta, 11/12/2026 09:00, Anfiteatro A
    const other = t.offerings.find((o) => o.id !== seeded.offeringId)!;
    await expect(saveExam(secretaria, null, other.id, exam({ date: seeded.date, time: "10:00", roomId: room("Sala D-2") }))).rejects.toThrow(
      /A turma EI2-M1 já tem prova de/,
    );
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    await expect(saveExam(secretaria, null, first.offerings[0].id, exam({ date: seeded.date, time: "10:30", roomId: room("Anfiteatro A") }))).rejects.toThrow(
      /A sala Anfiteatro A já está reservada/,
    );
    await expect(saveExam(secretaria, null, other.id, exam({ date: "30/02/2030" }))).rejects.toThrow(/Corrija/);
    // Too many students for the room.
    await expect(saveExam(secretaria, null, other.id, exam({ roomId: room("Sala de Reuniões C-3") }))).rejects.toThrow(/tem 8 lugares/);
  });

  it("sets, moves and cancels a test, telling the students and the docente each time", async () => {
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const off = t.offerings.find((o) => o.code === "EI204")!; // the demo docente's Matemática Discreta
    const before = (await noticesFor(student.userId)).length;

    await saveExam(secretaria, null, off.id, exam());
    let notes = await noticesFor(student.userId);
    expect(notes.length).toBe(before + 1);
    expect(notes.at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta marcada", href: "/estudante/horario" });
    expect(notes.at(-1)!.body).toMatch(/^14\/01\/2030, das 09:00 às 11:00, Sala B-14/);
    const docente = (await noticesFor(lecturer.userId)).find((n) => n.title === "Prova de frequência de Matemática Discreta marcada");
    expect(docente?.href).toBe("/docente/horario");

    const set = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.date === "2030-01-14")!;
    expect(set).toMatchObject({ kind: "frequencia", time: "09:00", durationMinutes: 120, room: "Sala B-14" });
    expect((await getTeachingTimetable(lecturer)).exams.some((e) => e.id === set.id)).toBe(true);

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

  it("check the docente and the invigilators are free, and tell the invigilators", async () => {
    const db = await getDb();
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const ei204 = t.offerings.find((o) => o.code === "EI204")!; // Mateus Kiala's
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    const loose = first.offerings[2];
    await db.update(schema.offerings).set({ lecturerId: null }).where(eq(schema.offerings.id, loose.id));
    const choices = await listInvigilatorChoices(secretaria);
    const id = (name: string) => choices.find((c) => c.name === name)!.id;
    const lutonda = await viewerFor("joaquim.lutonda@unipalanca.test");

    // Mateus Kiala can't on Friday afternoons: neither his own test nor someone else's to watch.
    await expect(saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-18", time: "15:00", roomId: room("Sala D-2") }))).rejects.toThrow(
      /Mateus Kiala não está disponível sexta/,
    );
    await expect(saveExam(secretaria, null, loose.id, exam({ date: "2030-01-18", time: "15:00", roomId: room("Sala D-2") }), [id("Mateus Kiala")])).rejects.toMatchObject({
      message: expect.stringMatching(/^Vigilância: Mateus Kiala não está disponível/),
      fieldErrors: { invigilators: expect.any(String) },
    });

    // His test on Thursday morning, watched by Isabel Cassoma (him too, by mistake: he is there anyway).
    await saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-17", time: "09:00", roomId: room("Sala B-14") }), [id("Isabel Cassoma"), id("Mateus Kiala")]);
    const set = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.date === "2030-01-17")!;
    expect(set.invigilators).toEqual([{ id: id("Isabel Cassoma"), name: "Isabel Cassoma" }]);
    const cassomaUser = await viewerFor("isabel.cassoma@unipalanca.test");
    expect((await noticesFor(cassomaUser.userId)).at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta marcada", href: "/docente/horario" });
    expect((await getTeachingTimetable(cassomaUser)).exams.find((e) => e.id === set.id)).toMatchObject({ invigilating: true });
    expect((await getTeachingTimetable(lecturer)).exams.find((e) => e.id === set.id)).toMatchObject({ invigilating: false });

    // An hour later, in another room: neither of them is free.
    const later = exam({ date: "2030-01-17", time: "10:00", roomId: room("Sala D-2") });
    await expect(saveExam(secretaria, null, loose.id, later, [id("Isabel Cassoma")])).rejects.toThrow(/Isabel Cassoma já vigia a prova de Matemática Discreta/);
    await expect(saveExam(secretaria, null, loose.id, later, [id("Mateus Kiala")])).rejects.toThrow(/Mateus Kiala já tem a prova de Matemática Discreta/);
    await expect(saveExam(secretaria, null, loose.id, later, ["nobody"])).rejects.toMatchObject({ fieldErrors: { invigilators: expect.any(String) } });
    // Nor can Isabel Cassoma now block that morning.
    const cassoma = (await listLecturerAvailability(secretaria)).find((l) => l.name === "Isabel Cassoma")!;
    await expect(addUnavailability(secretaria, cassoma.id, period({ weekday: "4", startsAt: "10:00", endsAt: "12:00" }))).rejects.toThrow(
      /Isabel Cassoma vigia a prova de Matemática Discreta \(turma EI2-M1\) a 17\/01\/2030 às 09:00/,
    );

    // Swapping the invigilator tells both: the one taken off and the one put on.
    const before = (await noticesFor(lecturer.userId)).length;
    await saveExam(secretaria, set.id, ei204.id, exam({ date: "2030-01-17", time: "09:00", roomId: room("Sala B-14") }), [id("Joaquim Lutonda")]);
    expect((await noticesFor(cassomaUser.userId)).at(-1)).toMatchObject({ title: "Já não vigia: Prova de frequência de Matemática Discreta" });
    expect((await noticesFor(lutonda.userId)).at(-1)).toMatchObject({ title: "Vigilância: Prova de frequência de Matemática Discreta" });
    // Nothing changed for the students or the docente.
    expect((await noticesFor(lecturer.userId)).length).toBe(before);
    const [entry] = await db
      .select({ summary: schema.auditLog.summary })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "prova.alterada"), eq(schema.auditLog.entityId, second.id)))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(entry.summary).toMatch(/Mudou os vigilantes .*vigilantes: Joaquim Lutonda/);

    // Cancelled: the invigilator hears too.
    await deleteExam(secretaria, set.id);
    expect((await noticesFor(lutonda.userId)).at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta: desmarcada" });
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.examInvigilators).where(eq(schema.examInvigilators.examId, set.id));
    expect(n).toBe(0);
  });
});

describe("timetable follow-ups", () => {
  const exam = (o: Partial<Record<"kind" | "epoch" | "date" | "time" | "duration" | "roomId", string>> = {}) => ({
    kind: "frequencia",
    epoch: "normal",
    date: "2030-01-14",
    time: "09:00",
    duration: "120",
    roomId: room("Sala B-14"),
    ...o,
  });

  it("rooms keep their equipment", async () => {
    const id = await saveRoom(secretaria, null, newRoom({ name: "Sala Multimédia", equipment: ["som", "projector", "som"] }));
    expect((await listRooms(secretaria)).find((r) => r.id === id)!.equipment).toEqual(["projector", "som"]);
    await expect(saveRoom(secretaria, id, newRoom({ name: "Sala Multimédia", equipment: ["piano"] }))).rejects.toMatchObject({ fieldErrors: { equipment: expect.any(String) } });
    await saveRoom(secretaria, id, newRoom({ name: "Sala Multimédia", equipment: ["projector", "acessivel"] }));
    const db = await getDb();
    const log = await db.select({ summary: schema.auditLog.summary }).from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(log.map((l) => l.summary)).toContain("Alterou a sala Sala Multimédia: equipamento: projector, acesso para cadeira de rodas");
    // The seed's rooms come equipped.
    expect((await listRooms(secretaria)).find((r) => r.name === "Lab. Informática 1")!.equipment).toContain("computadores");
    await deleteRoom(secretaria, id);
  });

  it("a docente can be away on a single date: tests then are refused, weekly lessons are not", async () => {
    const ei204 = (await getGroupTimetable(secretaria, second.id, semesterId))!.offerings.find((o) => o.code === "EI204")!; // Mateus Kiala's
    await expect(addUnavailability(lecturer, null, period({ onDate: "2020-01-07" }))).rejects.toMatchObject({ fieldErrors: { onDate: expect.any(String) } });
    // Tuesday 15/01/2030: the weekday he was given is ignored.
    await addUnavailability(lecturer, null, period({ weekday: "5", onDate: "2030-01-15", startsAt: "08:00", endsAt: "10:00", note: "Júri de mestrado" }));
    const day = (await getTeachingTimetable(lecturer)).periods.find((p) => p.onDate === "2030-01-15")!;
    expect(day).toMatchObject({ weekday: 2, startsAt: "08:00", endsAt: "10:00", semesterId: null });
    await expect(addUnavailability(lecturer, null, period({ onDate: "15/01/2030", startsAt: "09:00", endsAt: "11:00" }))).rejects.toThrow(/Já está indicado a 15\/01\/2030/);

    await expect(saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-15", time: "09:00" }))).rejects.toThrow(
      /Mateus Kiala não está disponível a 15\/01\/2030, das 08:00 às 10:00 \(Júri de mestrado\)/,
    );
    // A week later he is there.
    await saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-22", time: "09:00" }));
    const set = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.date === "2030-01-22")!;
    // And can't now take that morning off.
    await expect(addUnavailability(lecturer, null, period({ onDate: "2030-01-22", startsAt: "08:00", endsAt: "10:00" }))).rejects.toThrow(/Tem a prova de Matemática Discreta/);

    await deleteExam(secretaria, set.id);
    await removeUnavailability(lecturer, day.id);
  });

  it("Secretaria staff may invigilate, and too few people watching is flagged", async () => {
    const db = await getDb();
    const ei204 = (await getGroupTimetable(secretaria, second.id, semesterId))!.offerings.find((o) => o.code === "EI204")!;
    const choices = await listInvigilatorChoices(secretaria);
    expect(choices.find((c) => c.id === secretaria.userId)).toMatchObject({ name: "Teresa Neto", kind: "Secretaria académica" });
    expect(choices.find((c) => c.name === "Isabel Cassoma")).toMatchObject({ kind: "Docente" });
    // Students and the Tesouraria never watch over tests.
    await expect(saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-23" }), [student.userId])).rejects.toMatchObject({ fieldErrors: { invigilators: expect.any(String) } });

    const staffing = await saveExam(secretaria, null, ei204.id, exam({ date: "2030-01-23" }), [secretaria.userId]);
    expect(staffing).toEqual({ watching: 2, needed: Math.ceil(ei204.enrolled / 40), clashingStudents: 0, feesMoved: 0 });
    const set = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.date === "2030-01-23")!;
    expect(set).toMatchObject({ invigilators: [{ id: secretaria.userId, name: "Teresa Neto" }], watching: 2 });
    expect((await noticesFor(secretaria.userId)).at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta marcada", href: "/academico/horarios" });
    expect((await listMyInvigilations(secretaria)).find((w) => w.id === set.id)).toMatchObject({ date: "2030-01-23", classCode: "EI2-M1" });
    // Busy in two places at once: refused for the Secretaria too.
    const first = (await getGroupTimetable(secretaria, intake.id, semesterId))!;
    await expect(saveExam(secretaria, null, first.offerings[0].id, exam({ date: "2030-01-23", time: "10:00", roomId: room("Sala D-2") }), [secretaria.userId])).rejects.toThrow(
      /Teresa Neto já vigia a prova de Matemática Discreta/,
    );

    // One person for every 5 students: now too few.
    const [inst] = await db.select({ settings: schema.institutions.settings }).from(schema.institutions).where(eq(schema.institutions.id, secretaria.tenantId));
    await db.update(schema.institutions).set({ settings: { ...inst.settings, studentsPerInvigilator: 5 } }).where(eq(schema.institutions.id, secretaria.tenantId));
    try {
      const again = (await getGroupTimetable(secretaria, second.id, semesterId))!.exams.find((e) => e.id === set.id)!;
      expect(again.needed).toBe(Math.ceil(ei204.enrolled / 5));
      expect(again.needed).toBeGreaterThan(again.watching);
      expect((await listTimetableGroups(secretaria, semesterId)).find((g) => g.id === second.id)!.understaffed).toBeGreaterThan(0);
      expect(await saveExam(secretaria, set.id, ei204.id, exam({ date: "2030-01-23" }), [secretaria.userId])).toMatchObject({ watching: 2 });
    } finally {
      await db.update(schema.institutions).set({ settings: inst.settings }).where(eq(schema.institutions.id, secretaria.tenantId));
    }
    await deleteExam(secretaria, set.id);
    expect((await noticesFor(secretaria.userId)).at(-1)).toMatchObject({ title: "Prova de frequência de Matemática Discreta: desmarcada", href: "/academico/horarios" });
  });

  it("tells the timetable's keepers when new students no longer fit the room", async () => {
    const db = await getDb();
    const t = (await getGroupTimetable(secretaria, second.id, semesterId))!;
    const lesson = t.slots.find((x) => x.roomId === room("Sala B-14"))!;
    const before = (await noticesFor(secretaria.userId)).length;
    // As if the last student enrolled had just taken it one over the seats.
    await db.update(schema.rooms).set({ capacity: lesson.enrolled - 1 }).where(eq(schema.rooms.id, room("Sala B-14")));
    try {
      expect(await notifyOutgrownRooms(db, secretaria.tenantId, new Map([[lesson.offeringId, 1]]))).toBeGreaterThan(0);
      const note = (await noticesFor(secretaria.userId)).at(-1)!;
      expect(note).toMatchObject({ title: "Turma EI2-M1: sala pequena demais", href: `/academico/horarios?semestre=${semesterId}&turma=${second.id}` });
      expect(note.body).toContain(`${lesson.discipline}, aula de`);
      // The docente isn't the one to fix it.
      expect((await noticesFor(lecturer.userId)).some((n) => n.title === note.title)).toBe(false);
      // Already over before these students: not news.
      await db.update(schema.rooms).set({ capacity: lesson.enrolled - 2 }).where(eq(schema.rooms.id, room("Sala B-14")));
      expect(await notifyOutgrownRooms(db, secretaria.tenantId, new Map([[lesson.offeringId, 1]]))).toBe(0);
      expect((await noticesFor(secretaria.userId)).length).toBe(before + 1);
    } finally {
      await db.update(schema.rooms).set({ capacity: 35 }).where(eq(schema.rooms.id, room("Sala B-14")));
    }
  });
});
