import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays, DEFAULT_ATTENDANCE_POLICY, summarise, type AttendanceMark } from "@/lib/attendance";
import { todayInLuanda } from "@/lib/locale";
import {
  AttendanceError,
  createLesson,
  discardDraftLesson,
  getAttendanceOverview,
  getLesson,
  getMyAttendance,
  getMyOfferingAttendance,
  getOfferingAttendance,
  listJustifications,
  listLecturerOfferings,
  refreshAlerts,
  requestJustification,
  reviewJustification,
  saveRollCall,
} from "./attendance";

/**
 * Attendance against the seeded demo university in an in-memory PostgreSQL
 * (PGlite). EI204 (Estruturas de Dados) is taught by the demo docente; its
 * Friday slot (08:00–09:30) has no lessons in the seed, so the lessons here
 * are Fridays of the current semester.
 */

let docente: Viewer; // Mateus Kiala: EI202–EI204
let otherLecturer: Viewer; // Isabel Cassoma: EI205
let secretaria: Viewer;
let student: Viewer; // Edvânia, enrolled in every offering of the turma
let ei204: string;
let roster: { studentId: string; userId: string }[];
let myStudentId: string;

const FRIDAYS = ["2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30", "2026-11-06", "2026-11-13"];

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const allAs = (status: AttendanceMark) => roster.map((r) => ({ studentId: r.studentId, status }));

async function version(sessionId: string) {
  const db = await getDb();
  const [row] = await db.select({ v: schema.attendanceSessions.version }).from(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, sessionId));
  return row.v;
}

/** A submitted Friday lesson with everyone present except the given marks. */
async function submittedLesson(date: string, marks: Record<string, AttendanceMark> = {}) {
  const id = await createLesson(docente, ei204, { date, startsAt: "08:00" });
  await saveRollCall(docente, id, {
    version: await version(id),
    marks: roster.map((r) => ({ studentId: r.studentId, status: marks[r.studentId] ?? "presente" })),
    submit: true,
  });
  return id;
}

beforeAll(async () => {
  const db = await getDb();
  docente = await viewerFor("docente@unipalanca.test");
  otherLecturer = await viewerFor("isabel.cassoma@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const [o] = await db
    .select({ id: schema.offerings.id })
    .from(schema.offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(eq(schema.disciplines.code, "EI204"));
  ei204 = o.id;
  roster = await db
    .select({ studentId: schema.students.id, userId: schema.students.userId })
    .from(schema.offeringEnrollments)
    .innerJoin(schema.students, eq(schema.students.id, schema.offeringEnrollments.studentId))
    .where(eq(schema.offeringEnrollments.offeringId, ei204));
  myStudentId = roster.find((r) => r.userId === student.userId)!.studentId;
});

describe("the seeded and migrated attendance", () => {
  it("belongs to submitted lessons, one mark per student and lesson", async () => {
    const db = await getDb();
    const lessons = await db.select().from(schema.attendanceSessions).where(eq(schema.attendanceSessions.offeringId, ei204));
    expect(lessons.length).toBe(8);
    expect(lessons.every((l) => l.status === "submetida" && l.submittedAt && l.scheduleEntryId)).toBe(true);
    const marks = await db.select().from(schema.attendanceRecords).where(eq(schema.attendanceRecords.offeringId, ei204));
    expect(marks.length).toBe(8 * roster.length);
  });
});

describe("who may take the roll", () => {
  it("only the docente assigned to the discipline", async () => {
    await expect(createLesson(otherLecturer, ei204, { date: FRIDAYS[0], startsAt: "08:00" })).rejects.toThrow(/docente responsável/);
    await expect(createLesson(secretaria, ei204, { date: FRIDAYS[0], startsAt: "08:00" })).rejects.toThrow(/docente responsável/);
    await expect(createLesson(student, ei204, { date: FRIDAYS[0], startsAt: "08:00" })).rejects.toThrow(/docente responsável/);
    expect(await getOfferingAttendance(otherLecturer, ei204)).toBeNull();
    expect(await getOfferingAttendance(student, ei204)).toBeNull();
  });

  it("lists the docente's own disciplines only", async () => {
    const mine = await listLecturerOfferings(docente);
    expect(mine.map((o) => o.code)).toEqual(expect.arrayContaining(["EI202", "EI203", "EI204"]));
    expect(mine.map((o) => o.code)).not.toContain("EI205");
  });

  it("for a lesson of the offering's semester that has already happened", async () => {
    await expect(createLesson(docente, ei204, { date: addDays(todayInLuanda(), 1), startsAt: "08:00" })).rejects.toThrow(/já aconteceram/);
    await expect(createLesson(docente, ei204, { date: "2026-09-25", startsAt: "08:00" })).rejects.toThrow(/dentro do/);
    await expect(createLesson(docente, ei204, { date: FRIDAYS[0], startsAt: "25:00" })).rejects.toThrow(/hora de início/);
    await expect(createLesson(docente, randomUUID(), { date: FRIDAYS[0], startsAt: "08:00" })).rejects.toBeInstanceOf(AttendanceError);
  });
});

describe("a lesson's roll call", () => {
  let lessonId: string;

  it("opens as a draft linked to the timetable slot, and can't be opened twice", async () => {
    lessonId = await createLesson(docente, ei204, { date: FRIDAYS[0], startsAt: "08:00", topic: "Árvores binárias" });
    const lesson = await getLesson(docente, lessonId);
    expect(lesson?.lesson.status).toBe("rascunho");
    expect(lesson?.lesson.scheduleEntryId).not.toBeNull();
    expect(lesson?.lesson.endsAt?.slice(0, 5)).toBe("09:30");
    expect(lesson?.mode).toBe("rascunho");
    await expect(createLesson(docente, ei204, { date: FRIDAYS[0], startsAt: "08:00" })).rejects.toThrow(/Já existe/);
    // The same timetable slot that day, typed at another time, is still the same lesson.
    await expect(createLesson(docente, ei204, { date: FRIDAYS[0], startsAt: "08:10" })).rejects.toThrow(/Já existe/);
  });

  it("is invisible to students and the Secretaria while it is a draft", async () => {
    expect(await getLesson(secretaria, lessonId)).toBeNull();
    const mine = await getMyOfferingAttendance(student, ei204);
    expect(mine?.lessons.some((l) => l.sessionId === lessonId)).toBe(false);
  });

  it("marks only enrolled students, once each", async () => {
    const v = await version(lessonId);
    await expect(saveRollCall(docente, lessonId, { version: v, marks: [{ studentId: randomUUID(), status: "presente" }] })).rejects.toThrow(/inscritos/);
    const dup = roster[0].studentId;
    await expect(
      saveRollCall(docente, lessonId, {
        version: v,
        marks: [
          { studentId: dup, status: "presente" },
          { studentId: dup, status: "falta" },
        ],
      }),
    ).rejects.toThrow(/duas vezes/);
    expect(await version(lessonId)).toBe(v);
  });

  it("saves partial drafts and refuses to submit until everyone is marked", async () => {
    const half = roster.slice(0, 3).map((r) => ({ studentId: r.studentId, status: "presente" as const }));
    const r = await saveRollCall(docente, lessonId, { version: await version(lessonId), marks: half });
    expect(r.submitted).toBe(false);
    await expect(saveRollCall(docente, lessonId, { version: r.version, marks: [], submit: true })).rejects.toThrow(
      new RegExp(`Faltam marcar ${roster.length - 3} estudantes`),
    );
    // Un-marking in a draft removes the mark.
    const r2 = await saveRollCall(docente, lessonId, { version: r.version, marks: [{ studentId: roster[0].studentId, status: null }] });
    const lesson = await getLesson(docente, lessonId);
    expect(lesson?.roster.filter((x) => x.status).length).toBe(2);
    expect(r2.version).toBe(r.version + 1);
  });

  it("refuses a save made on an older version instead of overwriting", async () => {
    const stale = (await version(lessonId)) - 1;
    await expect(saveRollCall(docente, lessonId, { version: stale, marks: allAs("presente") })).rejects.toThrow(/alterada entretanto/);
  });

  it("lets only one of two simultaneous saves through", async () => {
    const v = await version(lessonId);
    const results = await Promise.allSettled([
      saveRollCall(docente, lessonId, { version: v, marks: allAs("presente") }),
      saveRollCall(docente, lessonId, { version: v, marks: allAs("falta") }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(AttendanceError);
    expect(await version(lessonId)).toBe(v + 1);
  });

  it("submits, records who and when, and only then counts for the student", async () => {
    const before = (await getMyAttendance(student))!.rows.find((r) => r.offeringId === ei204)!.summary.total;
    const marks = roster.map((r) => ({ studentId: r.studentId, status: (r.studentId === myStudentId ? "atraso" : "presente") as AttendanceMark }));
    const r = await saveRollCall(docente, lessonId, { version: await version(lessonId), marks, submit: true });
    expect(r.submitted).toBe(true);

    const lesson = (await getLesson(docente, lessonId))!;
    expect(lesson.lesson.status).toBe("submetida");
    expect(lesson.lesson.submittedBy).toBe(docente.userId);
    expect(lesson.history.map((h) => h.action)).toEqual(expect.arrayContaining(["criacao", "submissao"]));
    expect(lesson.mode).toBe("correcao");

    const db = await getDb();
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "presenca.aula_submetida"), eq(schema.auditLog.entityId, lessonId)));
    expect(audit.actorUserId).toBe(docente.userId);

    const after = (await getMyAttendance(student))!.rows.find((r) => r.offeringId === ei204)!.summary;
    expect(after.total).toBe(before + 1);
    const mine = await getMyOfferingAttendance(student, ei204);
    expect(mine?.lessons.find((l) => l.sessionId === lessonId)?.status).toBe("atraso");
    // Now the Secretaria can see it too.
    expect((await getLesson(secretaria, lessonId))?.mode).toBe("secretaria");
  });

  it("takes corrections to a submitted lesson only with a reason, keeps the old and new value, and tells the student", async () => {
    const v = await version(lessonId);
    await expect(saveRollCall(docente, lessonId, { version: v, marks: [{ studentId: myStudentId, status: "presente" }] })).rejects.toThrow(/motivo/);
    await expect(saveRollCall(docente, lessonId, { version: v, marks: [{ studentId: myStudentId, status: null }] })).rejects.toThrow(/mantêm/);

    const r = await saveRollCall(docente, lessonId, {
      version: v,
      marks: [{ studentId: myStudentId, status: "presente" }],
      reason: "Chegou a horas; marcado por engano",
    });
    expect(r.corrected).toBe(1);
    const db = await getDb();
    const [entry] = await db
      .select()
      .from(schema.attendanceAuditLog)
      .where(and(eq(schema.attendanceAuditLog.sessionId, lessonId), eq(schema.attendanceAuditLog.action, "alteracao")));
    expect(entry).toMatchObject({ studentId: myStudentId, oldValue: "atraso", newValue: "presente", reason: "Chegou a horas; marcado por engano", actorUserId: docente.userId });
    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, student.userId), eq(schema.notifications.kind, "presencas")))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(1);
    expect(note.title).toMatch(/Presença corrigida/);
  });

  it("closes to the docente after the edit window; the Secretaria can still correct, with a reason", async () => {
    const db = await getDb();
    await db
      .update(schema.attendanceSessions)
      .set({ submittedAt: new Date(Date.now() - (DEFAULT_ATTENDANCE_POLICY.editDays + 1) * 86_400_000) })
      .where(eq(schema.attendanceSessions.id, lessonId));
    expect((await getLesson(docente, lessonId))?.mode).toBeNull();
    const v = await version(lessonId);
    await expect(
      saveRollCall(docente, lessonId, { version: v, marks: [{ studentId: myStudentId, status: "falta" }], reason: "Correcção tardia" }),
    ).rejects.toThrow(/prazo/);
    await expect(saveRollCall(secretaria, lessonId, { version: v, marks: [{ studentId: myStudentId, status: "falta" }] })).rejects.toThrow(/motivo/);
    const r = await saveRollCall(secretaria, lessonId, {
      version: v,
      marks: [{ studentId: myStudentId, status: "falta" }],
      reason: "Ausência confirmada pelo docente por escrito",
    });
    expect(r.corrected).toBe(1);
  });

  it("never lets someone without the permission correct, even inside their âmbito", async () => {
    const reader: Viewer = { ...secretaria, role: "finance", grants: ["presencas.consultar"] };
    expect((await getLesson(reader, lessonId))?.mode).toBeNull();
    await expect(
      saveRollCall(reader, lessonId, { version: await version(lessonId), marks: [{ studentId: myStudentId, status: "presente" }], reason: "Sem permissão" }),
    ).rejects.toThrow(AttendanceError);
  });
});

describe("drafts", () => {
  it("can be thrown away, leaving a line in the activity log; submitted lessons can't", async () => {
    const id = await createLesson(docente, ei204, { date: FRIDAYS[5], startsAt: "08:00" });
    await saveRollCall(docente, id, { version: await version(id), marks: allAs("presente").slice(0, 2) });
    await discardDraftLesson(docente, id);
    const db = await getDb();
    expect(await db.select().from(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, id))).toHaveLength(0);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "presenca.rascunho_eliminado"));
    expect(log.summary).toMatch(/2 marcações/);

    const submitted = await submittedLesson(FRIDAYS[5]);
    await expect(discardDraftLesson(docente, submitted)).rejects.toThrow(/não se elimina/);
  });
});

describe("students", () => {
  it("see their own marks only", async () => {
    const mine = (await getMyAttendance(student))!;
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(await getMyAttendance(docente)).toBeNull();
    expect(await getMyOfferingAttendance(student, randomUUID())).toBeNull();
    // Another student's absence can't be "justified" by this student.
    const db = await getDb();
    const other = roster.find((r) => r.studentId !== myStudentId)!;
    const [theirs] = await db
      .select({ id: schema.attendanceRecords.id })
      .from(schema.attendanceRecords)
      .where(and(eq(schema.attendanceRecords.studentId, other.studentId), eq(schema.attendanceRecords.offeringId, ei204)))
      .limit(1);
    await expect(requestJustification(student, theirs.id, "Tentativa de justificar a falta de outra pessoa")).rejects.toThrow(/não encontrada/);
  });

  it("get the same numbers the calculation gives from the marks in the database", async () => {
    const db = await getDb();
    const marks = await db
      .select({ status: schema.attendanceRecords.status })
      .from(schema.attendanceRecords)
      .innerJoin(schema.attendanceSessions, eq(schema.attendanceSessions.id, schema.attendanceRecords.sessionId))
      .where(
        and(
          eq(schema.attendanceRecords.studentId, myStudentId),
          eq(schema.attendanceRecords.offeringId, ei204),
          eq(schema.attendanceSessions.status, "submetida"),
        ),
      );
    const counts = { presente: 0, falta: 0, atraso: 0, justificada: 0 };
    for (const m of marks) counts[m.status]++;
    const mine = (await getMyAttendance(student))!.rows.find((r) => r.offeringId === ei204)!.summary;
    expect(mine).toEqual(summarise(counts, DEFAULT_ATTENDANCE_POLICY));
  });
});

describe("justified absences", () => {
  let lessonId: string;
  let recordId: string;

  beforeAll(async () => {
    lessonId = await submittedLesson(FRIDAYS[1], { [myStudentId]: "falta" });
    const db = await getDb();
    const [r] = await db
      .select({ id: schema.attendanceRecords.id })
      .from(schema.attendanceRecords)
      .where(and(eq(schema.attendanceRecords.sessionId, lessonId), eq(schema.attendanceRecords.studentId, myStudentId)));
    recordId = r.id;
  });

  it("are requested by the student, once at a time, for faltas only", async () => {
    await expect(requestJustification(student, recordId, "curto")).rejects.toThrow(/pelo menos 10/);
    await requestJustification(student, recordId, "Fui ao Hospital Américo Boavida; levo a declaração.");
    await expect(requestJustification(student, recordId, "Outro pedido para a mesma falta, enquanto o primeiro está em análise.")).rejects.toThrow(
      /em análise/,
    );
    const mine = await getMyOfferingAttendance(student, ei204);
    const lesson = mine!.lessons.find((l) => l.sessionId === lessonId)!;
    expect(lesson.request?.status).toBe("pendente");
    expect(lesson.mayRequest).toBe(false);
    // The Secretaria is told.
    const db = await getDb();
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, secretaria.userId), eq(schema.notifications.title, "Pedido de justificação de falta")));
    expect(notes.length).toBeGreaterThan(0);
  });

  it("are decided only by the Secretaria within its âmbito; refusing needs an explanation", async () => {
    const [pending] = (await listJustifications(secretaria)).filter((j) => j.sessionId === lessonId);
    expect(pending.studentId).toBe(myStudentId);
    await expect(reviewJustification(docente, pending.id, "aceite", "")).rejects.toThrow(/permissão/);
    const elsewhere: Viewer = { ...secretaria, scopeCourseId: randomUUID() };
    expect((await listJustifications(elsewhere)).length).toBe(0);
    await expect(reviewJustification(elsewhere, pending.id, "aceite", "")).rejects.toThrow(/âmbito/);
    await expect(reviewJustification(secretaria, pending.id, "recusada", "")).rejects.toThrow(/Explique/);
  });

  it("when accepted, turn the falta into a justified absence, in the history, and tell the student", async () => {
    const before = (await getMyAttendance(student))!.rows.find((r) => r.offeringId === ei204)!.summary;
    const [pending] = (await listJustifications(secretaria)).filter((j) => j.sessionId === lessonId);
    await reviewJustification(secretaria, pending.id, "aceite", "Declaração médica conferida");
    await expect(reviewJustification(secretaria, pending.id, "recusada", "Decidir duas vezes")).rejects.toThrow(/já foi decidido/);

    const after = (await getMyAttendance(student))!.rows.find((r) => r.offeringId === ei204)!.summary;
    expect(after.falta).toBe(before.falta - 1);
    expect(after.justificada).toBe(before.justificada + 1);

    const db = await getDb();
    const [entry] = await db
      .select()
      .from(schema.attendanceAuditLog)
      .where(and(eq(schema.attendanceAuditLog.sessionId, lessonId), eq(schema.attendanceAuditLog.newValue, "justificada")));
    expect(entry).toMatchObject({ oldValue: "falta", actorUserId: secretaria.userId, reason: "Declaração médica conferida" });
    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, student.userId), eq(schema.notifications.title, "Falta justificada")));
    expect(note).toBeDefined();
    await expect(requestJustification(student, recordId, "Pedir de novo uma falta já justificada não faz sentido.")).rejects.toThrow(/Só se pede/);
  });
});

describe("warnings", () => {
  it("are sent once per level when a student drops below the warning and the minimum, and again after recovering", async () => {
    const db = await getDb();
    const policy = DEFAULT_ATTENDANCE_POLICY;
    const target = roster.find((r) => r.studentId !== myStudentId)!;
    const alerts = async () =>
      (
        await db
          .select({ level: schema.attendanceAlerts.level })
          .from(schema.attendanceAlerts)
          .where(and(eq(schema.attendanceAlerts.studentId, target.studentId), eq(schema.attendanceAlerts.offeringId, ei204)))
      )
        .map((a) => a.level)
        .sort();
    const notes = async () =>
      (
        await db
          .select({ title: schema.notifications.title })
          .from(schema.notifications)
          .where(and(eq(schema.notifications.userId, target.userId), eq(schema.notifications.kind, "presencas")))
      ).length;

    // Absent from three more lessons: well below 75 %.
    for (const date of FRIDAYS.slice(2, 5)) await submittedLesson(date, { [target.studentId]: "falta" });
    const summary = (await getOfferingAttendance(secretaria, ei204))!.roster.find((r) => r.studentId === target.studentId)!.summary;
    const sent = await notes();
    expect(summary.standing).not.toBe("regular");
    expect(await alerts()).toEqual(summary.standing === "limite" ? ["aviso", "limite"] : ["aviso"]);
    expect(sent).toBeGreaterThan(0);

    // Re-running sends nothing new.
    await refreshAlerts(db, docente.tenantId, ei204, policy, [target.studentId]);
    expect(await notes()).toBe(sent);

    // After recovering (marks corrected), the warning levels are cleared, so a new drop warns again.
    const lessons = await db
      .select({ id: schema.attendanceRecords.sessionId })
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.studentId, target.studentId),
          eq(schema.attendanceRecords.offeringId, ei204),
          inArray(schema.attendanceRecords.status, ["falta", "atraso"]),
        ),
      );
    await db
      .update(schema.attendanceRecords)
      .set({ status: "presente" })
      .where(and(eq(schema.attendanceRecords.studentId, target.studentId), inArray(schema.attendanceRecords.sessionId, lessons.map((l) => l.id))));
    await refreshAlerts(db, docente.tenantId, ei204, policy, [target.studentId]);
    expect(await alerts()).toEqual([]);
  });
});

describe("the Secretaria's overview", () => {
  it("lists students worst first, filters by risk and name, and respects the âmbito", async () => {
    const ei204Only = await getAttendanceOverview(secretaria, { offeringId: ei204 });
    expect(ei204Only.rows.length).toBe(roster.length);
    const all = await getAttendanceOverview(secretaria);
    // Below the minimum first, then near the limit, then the rest; worst rate first within each.
    const rank = { limite: 0, aviso: 1, regular: 2 } as const;
    for (let i = 1; i < all.rows.length; i++) {
      const [a, b] = [all.rows[i - 1].summary, all.rows[i].summary];
      expect(rank[a.standing] < rank[b.standing] || (rank[a.standing] === rank[b.standing] && (a.rate ?? 1) <= (b.rate ?? 1))).toBe(true);
    }
    // The seed gives the demo student a falta every third week in EI203: below the minimum.
    const below = await getAttendanceOverview(secretaria, { risk: "limite" });
    expect(below.rows.every((r) => r.summary.standing === "limite")).toBe(true);
    expect(below.rows.some((r) => r.studentId === myStudentId && r.code === "EI203")).toBe(true);
    const risky = await getAttendanceOverview(secretaria, { risk: "risco" });
    expect(risky.rows.every((r) => r.summary.standing !== "regular")).toBe(true);
    expect(risky.rows.length).toBeGreaterThanOrEqual(below.rows.length);
    expect(all.stats.belowMinimum).toBe(below.rows.length);

    const byName = await getAttendanceOverview(secretaria, { q: "edvania", offeringId: ei204 });
    expect(byName.rows.map((r) => r.studentId)).toEqual([myStudentId]);

    const elsewhere: Viewer = { ...secretaria, scopeCourseId: randomUUID() };
    expect((await getAttendanceOverview(elsewhere)).rows).toHaveLength(0);
    expect(await getOfferingAttendance(elsewhere, ei204)).toBeNull();
    await expect(getAttendanceOverview(docente)).rejects.toThrow(/permissão/);
  });
});
