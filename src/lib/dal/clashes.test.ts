import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { examStudentClashes, studentClashes } from "./clashes";
import { getTimetable, getUpcomingExams } from "./student";
import { enrolInOwedDiscipline, getOwedDisciplines, leaveOwedDiscipline } from "./student-records";
import { deleteExam, getGroupTimetable, listRooms, listSemesters, listTimetableGroups, saveExam, saveSlot } from "./timetable";

/**
 * A student who takes a disciplina still owed with another turma, and the
 * clashes that brings, on the seeded demo university: Celso Nzinga Mbala
 * (2nd year, EI2-M1) failed Matemática (EI101) last year; this year the
 * first-year turmas EI1-M1 and EI1-N1 have it open, with no students yet.
 */

let secretaria: Viewer;
let docente: Viewer;
let celso: Viewer;
let celsoId: string;
let semesterId: string;
let ei2: { id: string };
let ei1n: { id: string };
const rooms = new Map<string, string>();

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const exam = (o: Partial<Record<"kind" | "epoch" | "date" | "time" | "duration" | "roomId", string>> = {}) => ({
  kind: "frequencia",
  epoch: "normal",
  date: "2030-02-04",
  time: "09:00",
  duration: "120",
  roomId: "",
  ...o,
});

beforeAll(async () => {
  const db = await getDb();
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  const [st] = await db
    .select({ id: schema.students.id, email: schema.users.email })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.students.studentNumber, "20250186"));
  celsoId = st.id;
  celso = await viewerFor(st.email);
  semesterId = (await listSemesters(secretaria)).find((x) => x.isCurrent)!.id;
  const groups = await listTimetableGroups(secretaria, semesterId);
  ei2 = groups.find((g) => g.code === "EI2-M1")!;
  ei1n = groups.find((g) => g.code === "EI1-N1")!;
  for (const r of await listRooms(secretaria)) rooms.set(r.name, r.id);
});

describe("disciplinas owed, taken with another turma", () => {
  it("offer the student's failed disciplinas of earlier years, open in other turmas", async () => {
    await expect(getOwedDisciplines(docente, celsoId)).rejects.toThrow(/secretaria/);
    const owed = (await getOwedDisciplines(secretaria, celsoId))!;
    expect(owed.taking).toEqual([]);
    expect(owed.choices.map((c) => `${c.code} ${c.classCode}`)).toEqual(["EI101 EI1-M1", "EI101 EI1-N1"]);
    expect(owed.clashes).toEqual({ lessons: [], exams: [] });
    // The demo student owes only Estatística, a second-semester disciplina not open this year.
    const [edvania] = await (await getDb())
      .select({ id: schema.students.id })
      .from(schema.students)
      .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
      .where(eq(schema.users.email, "estudante@unipalanca.test"));
    expect((await getOwedDisciplines(secretaria, edvania.id))!.choices).toEqual([]);
  });

  it("enrol the student, who is told, once per disciplina", async () => {
    const db = await getDb();
    const owed = (await getOwedDisciplines(secretaria, celsoId))!;
    const night = owed.choices.find((c) => c.classCode === "EI1-N1")!;
    await expect(enrolInOwedDiscipline(secretaria, celsoId, "not-an-offering")).rejects.toMatchObject({ fieldErrors: { disciplina: expect.any(String) } });

    expect(await enrolInOwedDiscipline(secretaria, celsoId, night.id)).toEqual({ discipline: "Matemática", lessonClashes: 0, examClashes: 0 });
    const after = (await getOwedDisciplines(secretaria, celsoId))!;
    expect(after.taking).toMatchObject([{ id: night.id, classCode: "EI1-N1", hasRecords: false }]);
    expect(after.choices).toEqual([]); // the same disciplina in the morning turma is no longer offered
    await expect(enrolInOwedDiscipline(secretaria, celsoId, owed.choices[0].id)).rejects.toMatchObject({ fieldErrors: { disciplina: expect.any(String) } });

    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, celso.userId), eq(schema.notifications.title, "Inscrito em Matemática")));
    expect(note).toMatchObject({ href: "/estudante/horario" });
    expect(note.body).toContain("turma EI1-N1");
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "estudante.disciplina_inscrita"));
    expect(log.summary).toContain("Celso Nzinga Mbala");
  });

  it("flag a test that a student sits at the same time as another, on both turmas and for the student", async () => {
    const night = (await getGroupTimetable(secretaria, ei1n.id, semesterId))!;
    const matematica = night.offerings.find((o) => o.discipline === "Matemática")!;
    const morning = (await getGroupTimetable(secretaria, ei2.id, semesterId))!;
    const bd = morning.offerings.find((o) => o.discipline === "Bases de Dados I")!;

    expect(await saveExam(secretaria, null, bd.id, exam({ roomId: rooms.get("Sala B-14")! }))).toMatchObject({ clashingStudents: 0 });
    // An hour later, another room and docente: allowed, but Celso sits both.
    expect(await saveExam(secretaria, null, matematica.id, exam({ time: "10:00", roomId: rooms.get("Sala D-2")! }))).toMatchObject({ clashingStudents: 1 });

    const set = (await getGroupTimetable(secretaria, ei1n.id, semesterId))!.exams.find((e) => e.date === "2030-02-04")!;
    expect(set.clashes).toMatchObject([{ student: "Celso Nzinga Mbala", studentNumber: "20250186", other: { discipline: "Bases de Dados I", classCode: "EI2-M1" } }]);
    const other = (await getGroupTimetable(secretaria, ei2.id, semesterId))!.exams.find((e) => e.date === "2030-02-04")!;
    expect(other.clashes).toMatchObject([{ student: "Celso Nzinga Mbala", other: { discipline: "Matemática", classCode: "EI1-N1" } }]);
    const groups = await listTimetableGroups(secretaria, semesterId);
    expect(groups.find((g) => g.id === ei1n.id)!.clashing).toBe(1);
    expect(groups.find((g) => g.id === ei2.id)!.clashing).toBe(1);

    expect((await studentClashes(await getDb(), secretaria.tenantId, celsoId, semesterId)).exams).toHaveLength(1);
    expect((await getOwedDisciplines(secretaria, celsoId))!.clashes.exams[0].map((x) => x.discipline).sort()).toEqual(["Bases de Dados I", "Matemática"]);
    const mine = await getUpcomingExams(celso, 20);
    expect(mine.find((e) => e.id === set.id)).toMatchObject({ classCode: "EI1-N1", clashesWith: ["Bases de Dados I"] });
    expect(mine.find((e) => e.id === other.id)!.clashesWith).toEqual(["Matemática"]);
    // Edvânia sits only Bases de Dados I then: nothing to flag for her.
    expect((await getUpcomingExams(await viewerFor("estudante@unipalanca.test"), 20)).find((e) => e.id === other.id)!.clashesWith).toEqual([]);

    // Moved apart: no longer flagged.
    expect(await saveExam(secretaria, set.id, matematica.id, exam({ time: "14:00", roomId: rooms.get("Sala D-2")! }))).toMatchObject({ clashingStudents: 0 });
    expect(await examStudentClashes(await getDb(), secretaria.tenantId, [set.id, other.id])).toEqual([]);
    await saveExam(secretaria, set.id, matematica.id, exam({ time: "10:00", roomId: rooms.get("Sala D-2")! }));
  });

  it("count a recurso or época especial only for those admitted, once its pauta is open", async () => {
    const db = await getDb();
    const night = (await getGroupTimetable(secretaria, ei1n.id, semesterId))!;
    const set = night.exams.find((e) => e.date === "2030-02-04")!;
    const matematica = night.offerings.find((o) => o.id === set.offeringId)!;
    expect(await saveExam(secretaria, set.id, matematica.id, exam({ kind: "exame", epoch: "recurso", time: "10:00", roomId: rooms.get("Sala D-2")! }))).toMatchObject({
      clashingStudents: 1, // no recurso pauta yet: anyone enrolled may sit it
    });
    const [normal] = await db.select().from(schema.gradeSheets).where(eq(schema.gradeSheets.offeringId, matematica.id));
    const [resit] = await db
      .insert(schema.gradeSheets)
      .values({ tenantId: normal.tenantId, offeringId: matematica.id, epoch: "recurso", status: "rascunho", gradingSchemeId: normal.gradingSchemeId })
      .returning();
    expect(await examStudentClashes(db, secretaria.tenantId, [set.id])).toEqual([]);
    expect((await getUpcomingExams(celso, 20)).some((e) => e.id === set.id)).toBe(false);
    await db.insert(schema.grades).values({ tenantId: resit.tenantId, gradeSheetId: resit.id, studentId: celsoId });
    expect(await examStudentClashes(db, secretaria.tenantId, [set.id])).toHaveLength(1);
    await db.delete(schema.grades).where(eq(schema.grades.gradeSheetId, resit.id));
    await db.delete(schema.gradeSheets).where(eq(schema.gradeSheets.id, resit.id));
  });

  it("flag weekly lessons at the same time, in the student's timetable", async () => {
    const morning = (await getGroupTimetable(secretaria, ei2.id, semesterId))!;
    const lesson = morning.slots.find((x) => x.discipline !== "Métodos Numéricos")!; // not the night turma's docente
    const matematica = (await getGroupTimetable(secretaria, ei1n.id, semesterId))!.offerings.find((o) => o.discipline === "Matemática")!;
    await saveSlot(secretaria, null, matematica.id, { weekday: String(lesson.weekday), startsAt: lesson.startsAt, endsAt: lesson.endsAt, roomId: "", kind: "teorica" });

    const pairs = (await getOwedDisciplines(secretaria, celsoId))!.clashes.lessons;
    expect(pairs).toHaveLength(1);
    expect(pairs[0].map((x) => x.discipline).sort()).toEqual([lesson.discipline, "Matemática"].sort());
    const week = await getTimetable(celso);
    const extra = week.find((e) => e.discipline === "Matemática")!;
    expect(extra).toMatchObject({ otherTurma: "EI1-N1", clashesWith: [lesson.discipline] });
    expect(week.find((e) => e.id === lesson.id)).toMatchObject({ otherTurma: null, clashesWith: ["Matemática"] });
  });

  it("let the student leave the disciplina while it holds no grades or attendance", async () => {
    const db = await getDb();
    const { taking } = (await getOwedDisciplines(secretaria, celsoId))!;
    const [sheet] = await db.select().from(schema.gradeSheets).where(and(eq(schema.gradeSheets.offeringId, taking[0].id), eq(schema.gradeSheets.epoch, "normal")));
    const [grade] = await db.insert(schema.grades).values({ tenantId: sheet.tenantId, gradeSheetId: sheet.id, studentId: celsoId, continuous: 12 }).returning();
    expect((await getOwedDisciplines(secretaria, celsoId))!.taking[0].hasRecords).toBe(true);
    await expect(leaveOwedDiscipline(secretaria, celsoId, taking[0].id)).rejects.toThrow(/notas ou presenças/);
    await db.delete(schema.grades).where(eq(schema.grades.id, grade.id));

    expect(await leaveOwedDiscipline(secretaria, celsoId, taking[0].id)).toBe("Matemática");
    const after = (await getOwedDisciplines(secretaria, celsoId))!;
    expect(after.taking).toEqual([]);
    expect(after.clashes).toEqual({ lessons: [], exams: [] });
    expect(after.choices).toHaveLength(2);
    await expect(leaveOwedDiscipline(secretaria, celsoId, taking[0].id)).rejects.toThrow(/não está inscrito/);
    // His own turma's disciplinas are not for this.
    const own = (await getGroupTimetable(secretaria, ei2.id, semesterId))!.offerings[0];
    await expect(leaveOwedDiscipline(secretaria, celsoId, own.id)).rejects.toThrow(/não está inscrito/);

    for (const e of (await getGroupTimetable(secretaria, ei1n.id, semesterId))!.exams) await deleteExam(secretaria, e.id);
  });
});
