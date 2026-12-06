import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, like, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { closedDays, nextLessonGap, nextOccurrence, parseBreak } from "@/lib/calendar";
import {
  addBreak,
  addNationalHolidays,
  cancelLecturerLessonsOn,
  cancelLesson,
  getCalendar,
  getHolidayProposals,
  getMyLessonCalendar,
  getStudentCalendar,
  removeBreak,
  restoreLesson,
} from "./calendar";
import { createLesson, lessonsAheadFor } from "./attendance";
import { deleteExam, saveExam } from "./timetable";

/**
 * The lesson calendar against the seeded demo university: the 2026/27
 * holidays and Christmas break are seeded, and Matemática Discreta (EI204,
 * Mateus Kiala) has weekly lessons on Tuesday 09:45 and Friday 08:00, with roll
 * calls on Tuesdays up to 24/11/2026. "Today" is fixed where it matters.
 */

const TODAY = "2026-12-05";

let secretaria: Viewer;
let docente: Viewer;
let other: Viewer;
let student: Viewer;
let ei204: { id: string; semesterEnd: string };
let tuesday: string; // EI204's Tuesday 09:45 slot
let fe: string; // Faculdade de Engenharia
let fceg: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const breakInput = (o: Partial<Record<"startsOn" | "endsOn" | "label" | "kind" | "facultyId", string>> = {}) => ({
  startsOn: "2027-01-15",
  endsOn: "",
  label: "Dia da Universidade",
  kind: "outro",
  facultyId: "",
  ...o,
});

async function noticesTo(userId: string, title: string) {
  const db = await getDb();
  return db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), like(schema.notifications.title, `${title}%`)));
}

beforeAll(async () => {
  const db = await getDb();
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const [lutonda] = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(like(schema.users.fullName, "Joaquim Lutonda%"));
  other = await viewerFor(lutonda.email);
  const [row] = await db
    .select({ id: schema.offerings.id, semesterEnd: schema.semesters.endsOn })
    .from(schema.offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .innerJoin(schema.semesters, eq(schema.semesters.id, schema.offerings.semesterId))
    .where(and(eq(schema.disciplines.code, "EI204"), eq(schema.semesters.isCurrent, true)));
  ei204 = row;
  const [slot] = await db
    .select({ id: schema.scheduleEntries.id })
    .from(schema.scheduleEntries)
    .where(and(eq(schema.scheduleEntries.offeringId, ei204.id), eq(schema.scheduleEntries.weekday, 2)));
  tuesday = slot.id;
  const faculties = await db.select().from(schema.faculties);
  fe = faculties.find((f) => f.code === "FE")!.id;
  fceg = faculties.find((f) => f.code === "FCEG")!.id;
});

describe("calendar rules", () => {
  it("reads a day or a stretch without lessons", () => {
    expect(parseBreak(breakInput({ startsOn: "11/11/2026" }))).toEqual({
      value: { startsOn: "2026-11-11", endsOn: "2026-11-11", label: "Dia da Universidade", kind: "outro", facultyId: null },
    });
    expect(parseBreak(breakInput({ endsOn: "2027-01-10" }))).toMatchObject({ errors: { endsOn: expect.any(String) } });
    expect(parseBreak(breakInput({ endsOn: "2027-04-30" }))).toMatchObject({ errors: { endsOn: "No máximo 62 dias seguidos." } });
    expect(parseBreak(breakInput({ label: "x", kind: "nada" }))).toMatchObject({ errors: { label: expect.any(String), kind: expect.any(String) } });
  });

  it("lists the days a break covers and finds a lesson's next date without lesson", () => {
    expect([...closedDays([{ startsOn: "2026-12-30", endsOn: "2027-01-02" }], "2027-01-01", "2027-01-31")]).toEqual(["2027-01-01", "2027-01-02"]);
    expect(nextOccurrence(2, "2026-12-05")).toBe("2026-12-08");
    expect(nextOccurrence(6, "2026-12-05")).toBe("2026-12-05");
    const slot = { id: "a", weekday: 2 };
    expect(nextLessonGap(slot, TODAY, [{ slotId: "a", onDate: "2026-12-08", reason: "júri" }], [], null)).toEqual({ date: "2026-12-08", why: "júri", cancelled: true });
    const xmas = [{ startsOn: "2026-12-21", endsOn: "2027-01-01", label: "Férias", facultyId: null }];
    expect(nextLessonGap(slot, "2026-12-19", [], xmas, null)).toEqual({ date: "2026-12-22", why: "Férias", cancelled: false });
    expect(nextLessonGap(slot, "2026-12-19", [], [{ ...xmas[0], facultyId: "other" }], "mine")).toBeNull();
  });
});

describe("days without lessons", () => {
  it("are seeded for the year, and the Secretaria marks and removes more", async () => {
    const before = await getCalendar(secretaria, TODAY);
    expect(before.breaks.map((b) => b.label)).toContain("Férias de Natal e Ano Novo");
    expect(before.breaks.every((b) => b.mayEdit)).toBe(true);
    expect(before.cancelled.map((c) => c.onDate)).toContain("2026-12-08");

    await addBreak(secretaria, breakInput());
    await expect(addBreak(secretaria, breakInput())).rejects.toThrow(/já está marcado/);
    const after = await getCalendar(secretaria, TODAY);
    const added = after.breaks.find((b) => b.label === "Dia da Universidade")!;
    expect(added).toMatchObject({ startsOn: "2027-01-15", endsOn: "2027-01-15", faculty: null, days: 1 });

    // Not over recorded lessons, nor over a test.
    await expect(addBreak(secretaria, breakInput({ startsOn: "2026-11-02", label: "Dia dos Finados", kind: "feriado" }))).rejects.toThrow(/aula registada/);
    await expect(addBreak(secretaria, breakInput({ startsOn: "2026-12-11", label: "Ponte" }))).rejects.toThrow(/prova de Matemática Discreta/);
    // A test can't be set on it either.
    await expect(
      saveExam(secretaria, null, ei204.id, { kind: "frequencia", epoch: "normal", date: "2027-01-15", time: "09:00", duration: "120", roomId: "" }),
    ).rejects.toMatchObject({ fieldErrors: { date: expect.stringContaining("Dia da Universidade") } });

    await removeBreak(secretaria, added.id);
    expect((await getCalendar(secretaria, TODAY)).breaks.some((b) => b.id === added.id)).toBe(false);
  });

  it("staff limited to a faculty mark only their faculty's, and remove only those", async () => {
    const scoped = { ...secretaria, scopeFacultyId: fceg };
    // An empty "Para" means their own faculty.
    await addBreak(scoped, breakInput({ startsOn: "2027-01-18", label: "Jornadas de Gestão" }));
    await expect(addBreak(scoped, breakInput({ startsOn: "2027-01-19", label: "Outra", facultyId: fe }))).rejects.toMatchObject({
      fieldErrors: { facultyId: expect.any(String) },
    });
    const mine = await getCalendar(scoped, TODAY);
    const jornadas = mine.breaks.find((b) => b.label === "Jornadas de Gestão")!;
    expect(jornadas).toMatchObject({ facultyId: fceg, mayEdit: true });
    const xmas = mine.breaks.find((b) => b.label === "Férias de Natal e Ano Novo")!;
    expect(xmas.mayEdit).toBe(false);
    await expect(removeBreak(scoped, xmas.id)).rejects.toThrow(/universidade inteira/);
    expect(mine.faculties.map((f) => f.id)).toEqual([fceg]);

    // Another faculty's day doesn't touch Engineering's lessons.
    const db = await getDb();
    const one = (await lessonsAheadFor(db, secretaria.tenantId, [{ offeringId: ei204.id, semesterEnd: ei204.semesterEnd }], "2027-01-18")).get(ei204.id)!;
    await addBreak(secretaria, breakInput({ startsOn: "2027-01-19", label: "Jornadas de Engenharia", facultyId: fe }));
    const two = (await lessonsAheadFor(db, secretaria.tenantId, [{ offeringId: ei204.id, semesterEnd: ei204.semesterEnd }], "2027-01-18")).get(ei204.id)!;
    expect(two.ahead).toBe(one.ahead - 1); // Tuesday 19/01's lesson
  });
});

describe("cancelled lessons", () => {
  it("the docente cancels a lesson to come, and its students are told why", async () => {
    const db = await getDb();
    const count = async () =>
      (await lessonsAheadFor(db, docente.tenantId, [{ offeringId: ei204.id, semesterEnd: ei204.semesterEnd }], TODAY)).get(ei204.id)!.ahead;
    const before = await count();
    await cancelLesson(docente, { slotId: tuesday, date: "2027-01-12", reason: "reunião do conselho científico" }, TODAY);
    expect(await count()).toBe(before - 1);

    const told = await noticesTo(student.userId, "Aula cancelada: Matemática Discreta");
    expect(told.some((n) => n.body.includes("terça, 12/01/2027, das 09:45 às 11:15. Motivo: reunião do conselho científico"))).toBe(true);
    // The docente did it, so isn't told.
    expect(await noticesTo(docente.userId, "A Secretaria cancelou")).toHaveLength(0);

    await expect(cancelLesson(docente, { slotId: tuesday, date: "2027-01-12", reason: "outra vez" }, TODAY)).rejects.toThrow(/já está cancelada/);
    await expect(cancelLesson(docente, { slotId: tuesday, date: "2027-01-13", reason: "dia errado" }, TODAY)).rejects.toMatchObject({
      fieldErrors: { date: expect.stringContaining("esta aula é à terça") },
    });
    await expect(cancelLesson(docente, { slotId: tuesday, date: "2026-12-22", reason: "nas férias" }, TODAY)).rejects.toMatchObject({
      fieldErrors: { date: expect.stringContaining("Férias de Natal") },
    });
    // Given, with its roll call: can't be cancelled after the fact.
    await expect(cancelLesson(docente, { slotId: tuesday, date: "2026-11-24", reason: "não houve" }, "2026-11-30")).rejects.toThrow(/presenças submetidas/);
    // Too far back.
    await expect(cancelLesson(docente, { slotId: tuesday, date: "2026-11-17", reason: "não houve" }, TODAY)).rejects.toMatchObject({
      fieldErrors: { date: expect.stringContaining("duas semanas") },
    });
  });

  it("only its docente or the Secretaria cancel it; the Secretaria's cancelling tells the docente", async () => {
    await expect(cancelLesson(other, { slotId: tuesday, date: "2027-01-26", reason: "não é minha" }, TODAY)).rejects.toThrow(/Só o docente/);
    await expect(cancelLesson(student, { slotId: tuesday, date: "2027-01-26", reason: "quero folga" }, TODAY)).rejects.toThrow(/Só o docente/);
    await expect(
      cancelLesson({ ...secretaria, scopeFacultyId: fceg }, { slotId: tuesday, date: "2027-01-26", reason: "fora do âmbito" }, TODAY),
    ).rejects.toThrow(/Só o docente/);

    await cancelLesson(secretaria, { slotId: tuesday, date: "2027-01-26", reason: "a sala está em obras" }, TODAY);
    const [toDocente] = await noticesTo(docente.userId, "A Secretaria cancelou uma aula sua");
    expect(toDocente.body).toContain("Motivo: a sala está em obras. Os estudantes foram avisados.");
  });

  it("a cancellation to come can be undone, and the students are told", async () => {
    const mine = await getMyLessonCalendar(docente, TODAY);
    const c = mine.cancelled.find((x) => x.onDate === "2027-01-26")!;
    expect(c).toMatchObject({ discipline: "Matemática Discreta", reason: "a sala está em obras", byLecturer: false });
    await restoreLesson(docente, c.id, TODAY);
    expect((await noticesTo(student.userId, "Afinal há aula: Matemática Discreta")).length).toBeGreaterThan(0);
    expect((await getMyLessonCalendar(docente, TODAY)).cancelled.some((x) => x.id === c.id)).toBe(false);

    // Once its day has passed, it stays.
    const seeded = mine.cancelled.find((x) => x.onDate === "2026-12-08")!;
    await expect(restoreLesson(docente, seeded.id, "2026-12-09")).rejects.toThrow(/já passou/);
  });

  it("a roll call can't be opened for a cancelled lesson, nor on a day without lessons", async () => {
    // Tuesday 01/12 wasn't given: the docente says so (no one is told of a past lesson).
    await cancelLesson(docente, { slotId: tuesday, date: "2026-12-01", reason: "falta de energia no edifício" }, TODAY);
    await expect(createLesson(docente, ei204.id, { date: "2026-12-01", startsAt: "09:45" })).rejects.toThrow(/está cancelada \(falta de energia/);
    // Another time that day is a different lesson (a make-up one, say).
    expect(await createLesson(docente, ei204.id, { date: "2026-12-01", startsAt: "14:00" })).toMatch(/^[0-9a-f-]{36}$/);

    await addBreak(secretaria, breakInput({ startsOn: "2026-11-27", label: "Ponte do Dia da Independência" }));
    await expect(createLesson(docente, ei204.id, { date: "2026-11-27", startsAt: "09:45" })).rejects.toThrow(/não tem aulas \(Ponte/);
  });

  it("a docente's day off can cancel that day's lessons, leaving those already cancelled", async () => {
    const db = await getDb();
    // Tuesday 02/02: Sistemas Operativos at 08:00 and Matemática Discreta at 09:45.
    await cancelLesson(docente, { slotId: tuesday, date: "2027-02-02", reason: "antes" }, TODAY);
    expect(await cancelLecturerLessonsOn(docente, null, "2027-02-02", "08:00", "12:00", "júri de mestrado", TODAY)).toBe(1);
    const that = await db.select().from(schema.lessonCancellations).where(eq(schema.lessonCancellations.onDate, "2027-02-02"));
    expect(that.map((c) => c.reason).sort()).toEqual(["antes", "júri de mestrado"]);
  });

  it("the student sees what's coming: cancelled lessons and days without lessons", async () => {
    const db = await getDb();
    const [me] = await db.select().from(schema.students).where(eq(schema.students.userId, student.userId));
    const [current] = await db.select().from(schema.semesters).where(eq(schema.semesters.isCurrent, true));
    const seen = await getStudentCalendar(student, me.id, current.id, TODAY);
    expect(seen.cancelled.map((c) => [c.onDate, c.discipline])).toContainEqual(["2026-12-08", "Matemática Discreta"]);
    expect(seen.breaks.map((b) => b.label)).toEqual(expect.arrayContaining(["Férias de Natal e Ano Novo", "Dia de Natal e da Família"]));
    // Faculty of Economics' day isn't for an Engineering student.
    expect(seen.breaks.some((b) => b.label === "Jornadas de Gestão")).toBe(false);
  });
});

describe("national holidays", () => {
  const status = async (viewer: Viewer = secretaria) => {
    const p = await getHolidayProposals(viewer, null, TODAY);
    return { p, at: new Map(p.days.map((h) => [h.date, h])) };
  };

  it("are worked out for the year, with what the calendar already says", async () => {
    const { p, at } = await status();
    expect(p.year?.label).toBe("2026/2027");
    expect(p.mayMark).toBe(true);
    // Seeded: the 25th of December on its own, and inside the Christmas break.
    expect(at.get("2026-12-25")).toMatchObject({ status: "marcado", note: "Já marcado." });
    // Not seeded: the pontes, a Sunday and a Saturday.
    expect(at.get("2027-02-05")).toMatchObject({ label: "Dia do Início da Luta Armada de Libertação Nacional (ponte)", bridge: true, status: "livre", note: null });
    expect(at.get("2027-02-08")).toMatchObject({ label: "Carnaval (ponte)", status: "livre" });
    expect(at.get("2027-04-04")).toMatchObject({ label: "Dia da Paz e da Reconciliação Nacional", status: "livre", past: false });
    // Past, with lessons recorded that day: said plainly, not to fix.
    expect(at.get("2026-11-02")).toMatchObject({ status: "ocupado", past: true, note: expect.stringMatching(/^Houve aula registada de /) });
  });

  it("are marked at once for the whole university, each in the log, and left alone when already marked", async () => {
    const year = (await status()).p.year!.id;
    expect(await addNationalHolidays(secretaria, year, ["2027-04-04", "2027-05-01", "2026-12-25"], TODAY)).toEqual({ added: 2, alreadyMarked: 1 });
    const { at } = await status();
    expect(at.get("2027-04-04")).toMatchObject({ status: "marcado", note: "Já marcado." });
    const db = await getDb();
    const [paz] = await db.select().from(schema.teachingBreaks).where(eq(schema.teachingBreaks.startsOn, "2027-04-04"));
    expect(paz).toMatchObject({ endsOn: "2027-04-04", kind: "feriado", facultyId: null, label: "Dia da Paz e da Reconciliação Nacional" });
    const logged = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, paz.id));
    expect(logged[0].summary).toBe("Marcou 04/04/2027 sem aulas (feriado nacional: Dia da Paz e da Reconciliação Nacional) em 2026/2027");
    // Again: nothing more.
    expect(await addNationalHolidays(secretaria, year, ["2027-04-04"], TODAY)).toEqual({ added: 0, alreadyMarked: 1 });

    // Only the days the portal works out, of a year not over, from the list.
    await expect(addNationalHolidays(secretaria, year, ["2027-02-10"], TODAY)).rejects.toThrow(/da lista/);
    await expect(addNationalHolidays(secretaria, year, [], TODAY)).rejects.toThrow(/pelo menos um/);
    const [past] = await db.select().from(schema.academicYears).where(eq(schema.academicYears.label, "2025/2026"));
    await expect(addNationalHolidays(secretaria, past.id, ["2026-04-04"], TODAY)).rejects.toThrow(/ainda não terminou/);
  });

  it("a test on one refuses the lot, naming it, until it moves", async () => {
    const year = (await status()).p.year!.id;
    await saveExam(secretaria, null, ei204.id, { kind: "frequencia", epoch: "normal", date: "2027-02-05", time: "09:00", duration: "90", roomId: "" });
    const db = await getDb();
    const [exam] = await db
      .select({ id: schema.examSessions.id })
      .from(schema.examSessions)
      .where(and(eq(schema.examSessions.offeringId, ei204.id), sql`(${schema.examSessions.startsAt} at time zone 'Africa/Luanda')::date = '2027-02-05'`));
    const { at } = await status();
    expect(at.get("2027-02-05")).toMatchObject({ status: "ocupado", note: "Prova de Matemática Discreta (turma EI2-M1): mude-a primeiro em Horários." });
    await expect(addNationalHolidays(secretaria, year, ["2027-02-05", "2027-02-08"], TODAY)).rejects.toThrow(/^Nada foi marcado\. 05\/02\/2027/);
    expect((await status()).at.get("2027-02-08")?.status).toBe("livre");

    await deleteExam(secretaria, exam.id);
    expect(await addNationalHolidays(secretaria, year, ["2027-02-05", "2027-02-08"], TODAY)).toEqual({ added: 2, alreadyMarked: 0 });
  });

  it("staff limited to a faculty see them but can't mark them", async () => {
    const scoped = { ...secretaria, scopeFacultyId: fceg };
    const { p } = await status(scoped);
    expect(p.mayMark).toBe(false);
    expect(p.days.length).toBeGreaterThan(0);
    await expect(addNationalHolidays(scoped, p.year!.id, ["2027-03-22"], TODAY)).rejects.toThrow(/universidade inteira/);
    await expect(getHolidayProposals(docente, null, TODAY)).rejects.toThrow(/Sem permissão/);
  });
});
