import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { DEFAULT_ATTENDANCE_POLICY } from "@/lib/attendance";
import { getAttendanceOverview, getMyAttendance, lessonsAheadFor, refreshAlerts } from "./attendance";

/**
 * Lessons left before exclusion, against the seeded demo university. Matemática
 * (EI101) of the intake turma EI1-M1 has no timetable and no students in the
 * seed; the tests give it two weekly lessons and a test calendar, and count
 * with a fixed "today".
 */

let tenantId: string;
let offeringId: string;
let semesterEnd: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

beforeAll(async () => {
  const db = await getDb();
  const [row] = await db
    .select({ offeringId: schema.offerings.id, tenantId: schema.offerings.tenantId, semesterEnd: schema.semesters.endsOn })
    .from(schema.offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, schema.offerings.classGroupId))
    .innerJoin(schema.semesters, eq(schema.semesters.id, schema.offerings.semesterId))
    .where(and(eq(schema.disciplines.code, "EI101"), eq(schema.classGroups.code, "EI1-M1"), eq(schema.semesters.isCurrent, true)));
  ({ offeringId, tenantId, semesterEnd } = row);
});

describe("lessons left before exclusion", () => {
  it("counts nothing for a disciplina without a timetable", async () => {
    const db = await getDb();
    expect((await lessonsAheadFor(db, tenantId, [{ offeringId, semesterEnd }], "2026-11-02")).has(offeringId)).toBe(false);
  });

  it("counts the timetable's lessons up to the day before the época normal exam, less those already given", async () => {
    const db = await getDb();
    await db.insert(schema.scheduleEntries).values([
      { tenantId, offeringId, weekday: 1, startsAt: "08:00", endsAt: "10:00", kind: "teorica" },
      { tenantId, offeringId, weekday: 3, startsAt: "10:00", endsAt: "12:00", kind: "pratica" },
    ]);
    await db.insert(schema.examSessions).values([
      // A frequência doesn't stop the lessons; the exam does.
      { tenantId, offeringId, kind: "frequencia", epoch: "normal", startsAt: new Date("2026-11-10T09:00:00+01:00") },
      { tenantId, offeringId, kind: "exame", epoch: "normal", startsAt: new Date("2026-11-18T09:00:00+01:00") },
      { tenantId, offeringId, kind: "exame", epoch: "recurso", startsAt: new Date("2026-11-12T09:00:00+01:00") },
    ]);
    await db.insert(schema.attendanceSessions).values([
      // Given and submitted: not counted again. A draft is still to be counted.
      { tenantId, offeringId, sessionDate: "2026-11-04", startsAt: "10:00", status: "submetida", submittedAt: new Date() },
      { tenantId, offeringId, sessionDate: "2026-11-09", startsAt: "08:00", status: "rascunho" },
    ]);
    // Monday 02/11 to Tuesday 17/11: Mondays 02, 09, 16 and Wednesdays 04, 11, less the 04th.
    expect((await lessonsAheadFor(db, tenantId, [{ offeringId, semesterEnd }], "2026-11-02")).get(offeringId)).toEqual({ ahead: 4, until: "2026-11-17" });
    // After the exam, nothing is left.
    expect((await lessonsAheadFor(db, tenantId, [{ offeringId, semesterEnd }], "2026-11-20")).get(offeringId)).toEqual({ ahead: 0, until: "2026-11-17" });
  });

  it("tells a student below the minimum that it can no longer be reached, when the lessons are over", async () => {
    const db = await getDb();
    const [celso] = await db
      .select({ id: schema.students.id, userId: schema.students.userId })
      .from(schema.students)
      .where(eq(schema.students.studentNumber, "20250186"));
    await db.insert(schema.offeringEnrollments).values({ tenantId, offeringId, studentId: celso.id });
    const lessons = await db
      .insert(schema.attendanceSessions)
      .values(["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"].map((d) => ({ tenantId, offeringId, sessionDate: d, startsAt: "08:00", status: "submetida" as const, submittedAt: new Date() })))
      .returning();
    await db.insert(schema.attendanceRecords).values(
      lessons.map((l, i) => ({ tenantId, sessionId: l.id, offeringId, studentId: celso.id, sessionDate: l.sessionDate, status: i < 2 ? ("falta" as const) : ("presente" as const) })),
    );
    // The exam (18/11) is past, so no lessons are ahead: 2 absences in 5 lessons stay below 75 %.
    await refreshAlerts(db, tenantId, offeringId, DEFAULT_ATTENDANCE_POLICY, [celso.id]);
    const [notice] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, celso.userId), eq(schema.notifications.title, "Presenças abaixo do mínimo em Matemática")));
    expect(notice.body).toContain("Mesmo sem faltar mais, já não chega ao mínimo: só faltas justificadas o trazem de volta.");

    // The Secretaria's overview counts the same way.
    const secretaria = await viewerFor("academico@unipalanca.test");
    const row = (await getAttendanceOverview(secretaria, { offeringId })).rows.find((r) => r.studentId === celso.id)!;
    expect(row.allowance).toMatchObject({ held: row.summary.total, planned: row.summary.total + row.allowance!.ahead, maxAbsences: Math.floor((row.allowance!.planned * 25) / 100) });
    expect(row.allowance!.left).toBe(row.allowance!.maxAbsences - row.summary.effectiveAbsences);
  });

  it("without an exam date, counts to the end of the semester", async () => {
    const db = await getDb();
    await db.delete(schema.examSessions).where(eq(schema.examSessions.offeringId, offeringId));
    const next = (await lessonsAheadFor(db, tenantId, [{ offeringId, semesterEnd }], "2026-11-02")).get(offeringId)!;
    expect(next.until).toBe(semesterEnd);
    expect(next.ahead).toBeGreaterThan(4);
  });

  it("gives the student, per disciplina with a timetable, what is left by the end", async () => {
    const student = await viewerFor("estudante@unipalanca.test");
    const mine = (await getMyAttendance(student))!;
    const counted = mine.rows.filter((r) => r.allowance);
    expect(counted.length).toBeGreaterThan(0);
    for (const r of counted) {
      expect(r.allowance!.planned).toBe(r.summary.total + r.allowance!.ahead);
      expect(r.allowance!.left).toBe(r.allowance!.maxAbsences - r.summary.effectiveAbsences);
      expect(r.allowance!.until <= r.semesterEnd).toBe(true);
    }
  });
});
