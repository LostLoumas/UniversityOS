import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import {
  ATTENDANCE_LABEL,
  ATTENDANCE_MARKS,
  addDays,
  attendancePolicy,
  formatRate,
  hhmm,
  isoWeekday,
  lecturerMayEdit,
  lessonsAhead,
  absenceAllowance,
  allowanceText,
  NO_ATTENDANCE,
  parseTime,
  summarise,
  summariseOverall,
  type AttendanceCounts,
  type AttendanceMark,
  type AttendancePolicy,
  type AttendanceSummary,
} from "@/lib/attendance";
import { createHash } from "node:crypto";
import { fold, formatDate, parseDateDMY, todayInLuanda } from "@/lib/locale";
import { cleanFileName, formatBytes, MAX_FILE_BYTES, MAX_FILES, MAX_UPLOAD_BYTES, sniffUpload, type UploadType } from "@/lib/uploads";
import { can, canAny } from "@/lib/permissions";
import { breakOn, breaksBetween, calendarGaps } from "./calendar";
import { courseInScope, isCourseInScope } from "./scope";

/**
 * Attendance (presenças)
 *
 *   docente creates a lesson ──▶ rascunho ──submit──▶ submetida
 *                                  (marks, saved          │  corrections: the docente within the
 *                                   as often as needed)   │  edit window, the Secretaria after it,
 *                                                         ▼  always with a reason, all audited
 *
 * - Only the docente assigned to the offering creates lessons and takes the roll.
 * - Only enrolled students can be marked, once per lesson (unique index).
 * - Drafts are invisible to students and never count.
 * - Every lesson creation, submission and every change after submission goes
 *   to attendance_audit_log; submissions and corrections also to the activity log.
 * - Each save carries the lesson's version: a save based on an older version
 *   is refused instead of overwriting someone else's marks.
 * - Students read only their own marks, through `getMyAttendance`.
 */

export class AttendanceError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_PERMISSIONS = ["presencas.consultar", "presencas.gerir"] as const;

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

export async function loadPolicy(db: Pick<DB, "select">, tenantId: string): Promise<AttendancePolicy> {
  const [row] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, tenantId));
  return attendancePolicy(row?.settings);
}

/* ───────────────────────── Offerings and access ───────────────────────── */

async function loadOffering(db: DB, tenantId: string, offeringId: string) {
  if (!UUID.test(offeringId)) return null;
  const [row] = await db
    .select({
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      classGroupId: s.classGroups.id,
      classCode: s.classGroups.code,
      courseId: s.courses.id,
      course: s.courses.name,
      facultyId: s.departments.facultyId,
      semesterId: s.semesters.id,
      semester: s.semesters.label,
      semesterStart: s.semesters.startsOn,
      semesterEnd: s.semesters.endsOn,
      isCurrent: s.semesters.isCurrent,
      academicYear: s.academicYears.label,
      lecturerUserId: s.lecturers.userId,
      lecturerName: s.users.fullName,
    })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.offerings.id, offeringId), eq(s.offerings.tenantId, tenantId)));
  return row ?? null;
}

type Offering = NonNullable<Awaited<ReturnType<typeof loadOffering>>>;

/**
 * How the viewer may work with an offering's attendance:
 * - "docente": the lecturer assigned to it: creates lessons and takes the roll;
 * - "secretaria": `presencas.gerir` within their âmbito: corrects submitted lessons;
 * - "consulta": `presencas.consultar` within their âmbito: reads only;
 * - null: nothing (other lecturers, students, people outside the âmbito).
 */
export type AttendanceAccess = "docente" | "secretaria" | "consulta";

async function accessTo(db: DB, viewer: Viewer, off: Offering): Promise<AttendanceAccess | null> {
  if (viewer.role === "student") return null;
  if (viewer.role === "lecturer" && off.lecturerUserId === viewer.userId) return "docente";
  if (!canAny(viewer, VIEW_PERMISSIONS)) return null;
  if (!(await isCourseInScope(viewer, off.courseId, db))) return null;
  return can(viewer, "presencas.gerir") ? "secretaria" : "consulta";
}

async function enrolledStudents(db: DB, tenantId: string, offeringId: string) {
  return db
    .select({
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      fullName: s.users.fullName,
      userId: s.students.userId,
    })
    .from(s.offeringEnrollments)
    .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.offeringEnrollments.tenantId, tenantId), eq(s.offeringEnrollments.offeringId, offeringId)))
    .orderBy(asc(s.users.fullName));
}

/** Marks of submitted lessons, counted per offering and student. Key: `${offeringId}:${studentId}`. */
async function submittedCounts(db: DB, tenantId: string, offeringIds: string[], studentIds?: string[]) {
  const map = new Map<string, AttendanceCounts>();
  if (!offeringIds.length || (studentIds && !studentIds.length)) return map;
  const rows = await db
    .select({
      offeringId: s.attendanceRecords.offeringId,
      studentId: s.attendanceRecords.studentId,
      status: s.attendanceRecords.status,
      n: sql<number>`count(*)::int`,
    })
    .from(s.attendanceRecords)
    .innerJoin(s.attendanceSessions, eq(s.attendanceSessions.id, s.attendanceRecords.sessionId))
    .where(
      and(
        eq(s.attendanceRecords.tenantId, tenantId),
        eq(s.attendanceSessions.status, "submetida"),
        inArray(s.attendanceRecords.offeringId, offeringIds),
        studentIds ? inArray(s.attendanceRecords.studentId, studentIds) : undefined,
      ),
    )
    .groupBy(s.attendanceRecords.offeringId, s.attendanceRecords.studentId, s.attendanceRecords.status);
  for (const r of rows) {
    const key = `${r.offeringId}:${r.studentId}`;
    const c = map.get(key) ?? { ...NO_ATTENDANCE };
    c[r.status] = r.n;
    map.set(key, c);
  }
  return map;
}

/**
 * Timetable lessons still to come per offering, from today to the end of its
 * semester or the day before its época normal exam, whichever is first.
 * Lessons already submitted, cancelled lessons and days without lessons are
 * not counted. An offering without a timetable is left out: there is nothing
 * to count by.
 */
export async function lessonsAheadFor(
  db: Pick<DB, "select">,
  tenantId: string,
  offerings: readonly { offeringId: string; semesterEnd: string }[],
  today = todayInLuanda(),
) {
  const result = new Map<string, { ahead: number; until: string }>();
  const ids = offerings.map((o) => o.offeringId);
  if (!ids.length) return result;
  const slots = await db
    .select({ offeringId: s.scheduleEntries.offeringId, weekday: s.scheduleEntries.weekday, startsAt: s.scheduleEntries.startsAt })
    .from(s.scheduleEntries)
    .where(and(eq(s.scheduleEntries.tenantId, tenantId), inArray(s.scheduleEntries.offeringId, ids)));
  if (!slots.length) return result;
  const given = await db
    .select({ offeringId: s.attendanceSessions.offeringId, date: s.attendanceSessions.sessionDate, startsAt: s.attendanceSessions.startsAt })
    .from(s.attendanceSessions)
    .where(
      and(
        eq(s.attendanceSessions.tenantId, tenantId),
        inArray(s.attendanceSessions.offeringId, ids),
        eq(s.attendanceSessions.status, "submetida"),
        sql`${s.attendanceSessions.sessionDate} >= ${today}`,
      ),
    );
  const exams = await db
    .select({
      offeringId: s.examSessions.offeringId,
      day: sql<string>`min((${s.examSessions.startsAt} at time zone 'Africa/Luanda')::date)::text`,
    })
    .from(s.examSessions)
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        inArray(s.examSessions.offeringId, ids),
        eq(s.examSessions.kind, "exame"),
        eq(s.examSessions.epoch, "normal"),
      ),
    )
    .groupBy(s.examSessions.offeringId);
  const examDay = new Map(exams.map((e) => [e.offeringId, e.day]));
  const last = offerings.reduce((m, o) => (o.semesterEnd > m ? o.semesterEnd : m), today);
  const gaps = await calendarGaps(db, tenantId, [...new Set(slots.map((sl) => sl.offeringId))], today, last);
  for (const o of offerings) {
    const mine = slots.filter((sl) => sl.offeringId === o.offeringId);
    if (!mine.length) continue;
    const exam = examDay.get(o.offeringId);
    const until = exam && addDays(exam, -1) < o.semesterEnd ? addDays(exam, -1) : o.semesterEnd;
    const gap = gaps.get(o.offeringId);
    const taken = new Set([...given.filter((g) => g.offeringId === o.offeringId).map((g) => `${g.date} ${hhmm(g.startsAt)}`), ...(gap?.cancelled ?? [])]);
    result.set(o.offeringId, { ahead: lessonsAhead(mine, today, until, taken, gap?.closed), until });
  }
  return result;
}

/**
 * Students admitted to these offerings' exams despite their absences, by
 * decision of the Secretaria (see `exam-admissions.ts`). Key: `${offeringId}:${studentId}`.
 */
export async function admittedDespiteAbsences(db: Pick<DB, "select">, tenantId: string, offeringIds: string[]) {
  if (!offeringIds.length) return new Set<string>();
  const rows = await db
    .select({ offeringId: s.examAdmissions.offeringId, studentId: s.examAdmissions.studentId })
    .from(s.examAdmissions)
    .where(and(eq(s.examAdmissions.tenantId, tenantId), inArray(s.examAdmissions.offeringId, offeringIds), isNull(s.examAdmissions.revokedAt)));
  return new Set(rows.map((r) => `${r.offeringId}:${r.studentId}`));
}

/**
 * Students of an offering who have lost the right to sit its exams: below the
 * institution's attendance minimum, counted on submitted lessons only, and
 * only once there are enough lessons for the rate to mean something (the same
 * threshold as the warnings), unless the Secretaria admitted them to the exam
 * anyway. Used by the pauta workflow.
 */
export async function absenceExclusions(db: DB, tenantId: string, offeringId: string) {
  const policy = await loadPolicy(db, tenantId);
  const counts = await submittedCounts(db, tenantId, [offeringId]);
  const admitted = await admittedDespiteAbsences(db, tenantId, [offeringId]);
  const excluded = new Map<string, AttendanceSummary>();
  for (const [key, c] of counts) {
    const summary = summarise(c, policy);
    if (summary.standing === "limite" && summary.alertsDue && !admitted.has(key)) excluded.set(key.slice(offeringId.length + 1), summary);
  }
  return excluded;
}

/** One student's attendance in an offering (submitted lessons only). */
export async function studentStanding(db: DB, tenantId: string, offeringId: string, studentId: string) {
  const policy = await loadPolicy(db, tenantId);
  const counts = await submittedCounts(db, tenantId, [offeringId], [studentId]);
  return { policy, summary: summarise(counts.get(`${offeringId}:${studentId}`) ?? NO_ATTENDANCE, policy) };
}

/** The offering as the attendance screens show it, or null (no scope check). */
export const attendanceOffering = (db: DB, tenantId: string, offeringId: string) => loadOffering(db, tenantId, offeringId);

/**
 * Lessons a student had in another turma's disciplina before changing turma:
 * their marks now count for this offering (attendance_records.offering_id)
 * though the lesson belongs to the other turma. Per student: how many, and
 * from which turmas.
 */
async function carriedLessons(db: Pick<DB, "select">, tenantId: string, offeringId: string) {
  const rows = await db
    .select({ studentId: s.attendanceRecords.studentId, classCode: s.classGroups.code, n: sql<number>`count(*)::int` })
    .from(s.attendanceRecords)
    .innerJoin(s.attendanceSessions, eq(s.attendanceSessions.id, s.attendanceRecords.sessionId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.attendanceSessions.offeringId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.attendanceRecords.tenantId, tenantId),
        eq(s.attendanceRecords.offeringId, offeringId),
        ne(s.attendanceSessions.offeringId, offeringId),
        eq(s.attendanceSessions.status, "submetida"),
      ),
    )
    .groupBy(s.attendanceRecords.studentId, s.classGroups.code);
  const by = new Map<string, { lessons: number; from: string[] }>();
  for (const r of rows) {
    const c = by.get(r.studentId) ?? { lessons: 0, from: [] };
    c.lessons += r.n;
    c.from.push(r.classCode);
    by.set(r.studentId, c);
  }
  return by;
}

/* ───────────────────────── Alerts ───────────────────────── */

/**
 * Warn students whose attendance in an offering fell below the warning or the
 * minimum, once per level. A student who recovers is warned again if they
 * fall back. Runs in the same transaction as the change that triggered it.
 */
export async function refreshAlerts(db: DB, tenantId: string, offeringId: string, policy: AttendancePolicy, studentIds?: string[]) {
  const [off] = await db
    .select({ discipline: s.disciplines.name, semesterEnd: s.semesters.endsOn })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(eq(s.offerings.id, offeringId));
  const next = (await lessonsAheadFor(db, tenantId, [{ offeringId, semesterEnd: off.semesterEnd }])).get(offeringId);
  const students = (await enrolledStudents(db, tenantId, offeringId)).filter((st) => !studentIds || studentIds.includes(st.studentId));
  const counts = await submittedCounts(
    db,
    tenantId,
    [offeringId],
    students.map((st) => st.studentId),
  );
  for (const st of students) {
    const summary = summarise(counts.get(`${offeringId}:${st.studentId}`) ?? NO_ATTENDANCE, policy);
    const due: ("aviso" | "limite")[] = !summary.alertsDue
      ? []
      : summary.standing === "limite"
        ? ["aviso", "limite"]
        : summary.standing === "aviso"
          ? ["aviso"]
          : [];
    const clear = (["aviso", "limite"] as const).filter((l) => !due.includes(l) && summary.alertsDue);
    if (clear.length) {
      await db
        .delete(s.attendanceAlerts)
        .where(
          and(
            eq(s.attendanceAlerts.studentId, st.studentId),
            eq(s.attendanceAlerts.offeringId, offeringId),
            inArray(s.attendanceAlerts.level, clear),
          ),
        );
    }
    if (!due.length) continue;
    const sent = await db
      .insert(s.attendanceAlerts)
      .values(due.map((level) => ({ tenantId, studentId: st.studentId, offeringId, level })))
      .onConflictDoNothing()
      .returning({ level: s.attendanceAlerts.level });
    const levels = new Set(sent.map((a) => a.level));
    if (!levels.size) continue;
    const rate = formatRate(summary.rate);
    // What is still possible by the end of the semester, when the timetable says how many lessons are left.
    const allowance = next ? absenceAllowance(summary, next.ahead, policy) : null;
    const outlook = allowance ? ` ${allowanceText(allowance, summary.standing)}` : "";
    await db.insert(s.notifications).values(
      levels.has("limite")
        ? {
            tenantId,
            userId: st.userId,
            kind: "presencas" as const,
            title: `Presenças abaixo do mínimo em ${off.discipline}`,
            body: `A sua assiduidade está em ${rate}, abaixo dos ${policy.minPercent}% exigidos para ir a exame.${outlook} Se tem faltas por justificar, peça a justificação no portal; fale com o docente ou a Secretaria.`,
            href: `/estudante/presencas/${offeringId}`,
          }
        : {
            tenantId,
            userId: st.userId,
            kind: "presencas" as const,
            title: `Atenção às presenças em ${off.discipline}`,
            body: `A sua assiduidade está em ${rate}. O mínimo é ${policy.minPercent}%; abaixo disso perde o direito a exame.${outlook}`,
            href: `/estudante/presencas/${offeringId}`,
          },
    );
  }
}

/* ───────────────────────── Docente ───────────────────────── */

/** The lecturer's offerings, current semester first, with how far the roll calls have gone. */
export async function listLecturerOfferings(viewer: Viewer) {
  const db = await getDb();
  const offerings = await db
    .select({
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      classCode: s.classGroups.code,
      course: s.courses.name,
      semester: s.semesters.label,
      academicYear: s.academicYears.label,
      semesterStart: s.semesters.startsOn,
      isCurrent: s.semesters.isCurrent,
    })
    .from(s.offerings)
    .innerJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.offerings.tenantId, viewer.tenantId), eq(s.lecturers.userId, viewer.userId)))
    .orderBy(desc(s.semesters.isCurrent), desc(s.semesters.startsOn), asc(s.disciplines.name));
  if (!offerings.length) return [];
  const ids = offerings.map((o) => o.offeringId);
  const policy = await loadPolicy(db, viewer.tenantId);

  const lessons = await db
    .select({
      offeringId: s.attendanceSessions.offeringId,
      submitted: sql<number>`count(*) filter (where ${s.attendanceSessions.status} = 'submetida')::int`,
      drafts: sql<number>`count(*) filter (where ${s.attendanceSessions.status} = 'rascunho')::int`,
      last: sql<string | null>`max(${s.attendanceSessions.sessionDate}) filter (where ${s.attendanceSessions.status} = 'submetida')`,
    })
    .from(s.attendanceSessions)
    .where(and(eq(s.attendanceSessions.tenantId, viewer.tenantId), inArray(s.attendanceSessions.offeringId, ids)))
    .groupBy(s.attendanceSessions.offeringId);
  const enrolled = await db
    .select({ offeringId: s.offeringEnrollments.offeringId, n: sql<number>`count(*)::int` })
    .from(s.offeringEnrollments)
    .where(and(eq(s.offeringEnrollments.tenantId, viewer.tenantId), inArray(s.offeringEnrollments.offeringId, ids)))
    .groupBy(s.offeringEnrollments.offeringId);
  const counts = await submittedCounts(db, viewer.tenantId, ids);
  const atRisk = new Map<string, number>();
  for (const [key, c] of counts) {
    const sum = summarise(c, policy);
    if (sum.standing !== "regular") {
      const id = key.split(":")[0];
      atRisk.set(id, (atRisk.get(id) ?? 0) + 1);
    }
  }
  const byOffering = new Map(lessons.map((l) => [l.offeringId, l]));
  const enrolledBy = new Map(enrolled.map((e) => [e.offeringId, e.n]));
  return offerings.map((o) => ({
    ...o,
    submitted: byOffering.get(o.offeringId)?.submitted ?? 0,
    drafts: byOffering.get(o.offeringId)?.drafts ?? 0,
    lastLesson: byOffering.get(o.offeringId)?.last ?? null,
    enrolled: enrolledBy.get(o.offeringId) ?? 0,
    atRisk: atRisk.get(o.offeringId) ?? 0,
  }));
}

/** An offering's lessons and each student's attendance in it. Null when not found or not the viewer's to see. */
export async function getOfferingAttendance(viewer: Viewer, offeringId: string) {
  const db = await getDb();
  const off = await loadOffering(db, viewer.tenantId, offeringId);
  if (!off) return null;
  const access = await accessTo(db, viewer, off);
  if (!access) return null;
  const policy = await loadPolicy(db, viewer.tenantId);

  const sessions = await db
    .select({
      id: s.attendanceSessions.id,
      sessionDate: s.attendanceSessions.sessionDate,
      startsAt: s.attendanceSessions.startsAt,
      endsAt: s.attendanceSessions.endsAt,
      kind: s.attendanceSessions.kind,
      topic: s.attendanceSessions.topic,
      status: s.attendanceSessions.status,
      submittedAt: s.attendanceSessions.submittedAt,
      presente: sql<number>`count("attendance_records"."id") filter (where "attendance_records"."status" = 'presente')::int`,
      atraso: sql<number>`count("attendance_records"."id") filter (where "attendance_records"."status" = 'atraso')::int`,
      falta: sql<number>`count("attendance_records"."id") filter (where "attendance_records"."status" = 'falta')::int`,
      justificada: sql<number>`count("attendance_records"."id") filter (where "attendance_records"."status" = 'justificada')::int`,
    })
    .from(s.attendanceSessions)
    .leftJoin(s.attendanceRecords, eq(s.attendanceRecords.sessionId, s.attendanceSessions.id))
    .where(and(eq(s.attendanceSessions.tenantId, viewer.tenantId), eq(s.attendanceSessions.offeringId, offeringId)))
    .groupBy(s.attendanceSessions.id)
    .orderBy(desc(s.attendanceSessions.sessionDate), desc(s.attendanceSessions.startsAt));

  const students = await enrolledStudents(db, viewer.tenantId, offeringId);
  const counts = await submittedCounts(db, viewer.tenantId, [offeringId]);
  const carried = await carriedLessons(db, viewer.tenantId, offeringId);
  const next = (await lessonsAheadFor(db, viewer.tenantId, [{ offeringId, semesterEnd: off.semesterEnd }])).get(offeringId) ?? null;
  const roster = students.map((st) => {
    const summary = summarise(counts.get(`${offeringId}:${st.studentId}`) ?? NO_ATTENDANCE, policy);
    return {
      studentId: st.studentId,
      studentNumber: st.studentNumber,
      fullName: st.fullName,
      summary,
      allowance: next ? absenceAllowance(summary, next.ahead, policy) : null,
      carried: carried.get(st.studentId) ?? null,
    };
  });

  const slots = await db
    .select({
      id: s.scheduleEntries.id,
      weekday: s.scheduleEntries.weekday,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      kind: s.scheduleEntries.kind,
      room: s.rooms.name,
    })
    .from(s.scheduleEntries)
    .leftJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
    .where(and(eq(s.scheduleEntries.tenantId, viewer.tenantId), eq(s.scheduleEntries.offeringId, offeringId)))
    .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt));

  // Timetabled lessons of the last two weeks that have no roll call yet,
  // except those cancelled and days without lessons.
  const today = todayInLuanda();
  const gap = (await calendarGaps(db, viewer.tenantId, [offeringId], addDays(today, -13), today)).get(offeringId);
  const taken = new Set([...sessions.map((x) => `${x.sessionDate} ${hhmm(x.startsAt)}`), ...(gap?.cancelled ?? [])]);
  const missing: { slotId: string; date: string; startsAt: string; endsAt: string; kind: "teorica" | "pratica" }[] = [];
  for (let back = 0; back < 14 && missing.length < 4; back++) {
    const date = addDays(today, -back);
    if (date < off.semesterStart || date > off.semesterEnd || gap?.closed.has(date)) continue;
    for (const slot of slots.filter((sl) => sl.weekday === isoWeekday(date))) {
      if (!taken.has(`${date} ${hhmm(slot.startsAt)}`)) {
        missing.push({ slotId: slot.id, date, startsAt: hhmm(slot.startsAt), endsAt: hhmm(slot.endsAt), kind: slot.kind });
      }
    }
  }

  return {
    offering: off,
    access,
    policy,
    // Drafts are the docente's working copies.
    sessions: access === "docente" ? sessions : sessions.filter((x) => x.status === "submetida"),
    roster,
    /** Timetable lessons still to come, and up to when they are counted; null without a timetable. */
    ahead: next,
    slots,
    missing: access === "docente" ? missing : [],
    today,
  };
}

type LessonInput = { date: string; startsAt: string; endsAt?: string; kind?: string; topic?: string };

/** Validate a lesson's date and times; returns the clean values. */
function parseLesson(input: LessonInput, off: Offering, today: string) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date.trim()) ? input.date.trim() : parseDateDMY(input.date);
  if (!date) throw new AttendanceError("Indique a data da aula (DD/MM/AAAA).");
  if (date > today) throw new AttendanceError("Só se registam presenças de aulas que já aconteceram.");
  if (date < off.semesterStart || date > off.semesterEnd) {
    throw new AttendanceError(`A data tem de estar dentro do ${off.semester} (${formatDate(off.semesterStart)} a ${formatDate(off.semesterEnd)}).`);
  }
  const startsAt = parseTime(input.startsAt ?? "");
  if (!startsAt) throw new AttendanceError("Indique a hora de início (HH:MM).");
  const endsAt = input.endsAt?.trim() ? parseTime(input.endsAt) : null;
  if (input.endsAt?.trim() && !endsAt) throw new AttendanceError("Hora de fim inválida (HH:MM).");
  if (endsAt && endsAt <= startsAt) throw new AttendanceError("A aula tem de terminar depois de começar.");
  const kind = input.kind === "pratica" ? "pratica" : "teorica";
  const topic = input.topic?.trim() || null;
  if (topic && topic.length > 500) throw new AttendanceError("O sumário tem no máximo 500 caracteres.");
  return { date, startsAt, endsAt, kind, topic } as const;
}

/** The timetable slot a lesson falls in: same weekday, starting within the slot. */
async function matchSlot(db: DB, tenantId: string, offeringId: string, date: string, startsAt: string) {
  const slots = await db
    .select()
    .from(s.scheduleEntries)
    .where(
      and(
        eq(s.scheduleEntries.tenantId, tenantId),
        eq(s.scheduleEntries.offeringId, offeringId),
        eq(s.scheduleEntries.weekday, isoWeekday(date)),
      ),
    );
  return slots.find((sl) => hhmm(sl.startsAt) <= startsAt && startsAt < hhmm(sl.endsAt)) ?? null;
}

/** A roll call can't be opened on a day without lessons, nor for a timetable lesson cancelled that day. */
async function assertLessonDay(db: DB, tenantId: string, off: Offering, date: string, slot: { id: string } | null) {
  const closed = breakOn(await breaksBetween(db, tenantId, date, date), off.facultyId, date);
  if (closed) throw new AttendanceError(`${formatDate(date)} não tem aulas (${closed.label}). Se houve aula, peça à Secretaria que corrija o calendário.`);
  if (!slot) return;
  const [cancelled] = await db
    .select({ reason: s.lessonCancellations.reason })
    .from(s.lessonCancellations)
    .where(and(eq(s.lessonCancellations.scheduleEntryId, slot.id), eq(s.lessonCancellations.onDate, date)));
  if (cancelled) {
    throw new AttendanceError(`A aula de ${formatDate(date)} está cancelada (${cancelled.reason}). Se afinal houve aula, retire o cancelamento no Horário primeiro.`);
  }
}

function duplicateLesson(date: string, startsAt: string) {
  return new AttendanceError(
    `Já existe a aula de ${formatDate(date)} às ${startsAt} (ou outra no mesmo horário desse dia). Abra-a na lista de aulas para continuar.`,
  );
}

/** The docente opens a lesson's roll call, as a draft. Returns the lesson id. */
export async function createLesson(viewer: Viewer, offeringId: string, input: LessonInput) {
  const db = await getDb();
  const off = await loadOffering(db, viewer.tenantId, offeringId);
  if (!off) throw new AttendanceError("Disciplina não encontrada.");
  if ((await accessTo(db, viewer, off)) !== "docente") {
    throw new AttendanceError("Apenas o docente responsável pela disciplina regista as presenças.");
  }
  const lesson = parseLesson(input, off, todayInLuanda());
  const slot = await matchSlot(db, viewer.tenantId, offeringId, lesson.date, lesson.startsAt);
  await assertLessonDay(db, viewer.tenantId, off, lesson.date, slot);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(s.attendanceSessions)
        .values({
          tenantId: viewer.tenantId,
          offeringId,
          scheduleEntryId: slot?.id ?? null,
          sessionDate: lesson.date,
          startsAt: lesson.startsAt,
          endsAt: lesson.endsAt ?? (slot ? hhmm(slot.endsAt) : null),
          kind: input.kind ? lesson.kind : (slot?.kind ?? lesson.kind),
          topic: lesson.topic,
          createdBy: viewer.userId,
          updatedBy: viewer.userId,
        })
        .returning({ id: s.attendanceSessions.id });
      await tx.insert(s.attendanceAuditLog).values({
        tenantId: viewer.tenantId,
        sessionId: row.id,
        action: "criacao",
        newValue: `${lesson.date} ${lesson.startsAt}`,
        actorUserId: viewer.userId,
      });
      return row.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicateLesson(lesson.date, lesson.startsAt);
    throw e;
  }
}

async function loadLesson(db: DB, tenantId: string, sessionId: string) {
  if (!UUID.test(sessionId)) return null;
  const [row] = await db
    .select()
    .from(s.attendanceSessions)
    .where(and(eq(s.attendanceSessions.id, sessionId), eq(s.attendanceSessions.tenantId, tenantId)));
  if (!row) return null;
  const off = await loadOffering(db, tenantId, row.offeringId);
  return off ? { lesson: row, off } : null;
}

type Lesson = typeof s.attendanceSessions.$inferSelect;

/** What the viewer may change in a lesson, and whether a reason is needed. */
function editMode(access: AttendanceAccess | null, lesson: Lesson, policy: AttendancePolicy, now = new Date()) {
  if (access === "docente") {
    if (lesson.status === "rascunho") return { mode: "rascunho" as const, reasonRequired: false };
    if (lecturerMayEdit(lesson, policy, now)) return { mode: "correcao" as const, reasonRequired: true };
    return { mode: null, reasonRequired: false };
  }
  if (access === "secretaria" && lesson.status === "submetida") return { mode: "secretaria" as const, reasonRequired: true };
  return { mode: null, reasonRequired: false };
}

/** A lesson with its roll call, history and what the viewer may do with it. Null when not theirs to see. */
export async function getLesson(viewer: Viewer, sessionId: string) {
  const db = await getDb();
  const found = await loadLesson(db, viewer.tenantId, sessionId);
  if (!found) return null;
  const { lesson, off } = found;
  const access = await accessTo(db, viewer, off);
  if (!access) return null;
  // A draft is the docente's working copy.
  if (lesson.status === "rascunho" && access !== "docente") return null;
  const policy = await loadPolicy(db, viewer.tenantId);

  const students = await enrolledStudents(db, viewer.tenantId, off.offeringId);
  const records = await db
    .select()
    .from(s.attendanceRecords)
    .where(and(eq(s.attendanceRecords.tenantId, viewer.tenantId), eq(s.attendanceRecords.sessionId, sessionId)));
  const justifications = records.length
    ? await db
        .select({
          recordId: s.absenceJustifications.recordId,
          status: s.absenceJustifications.status,
          reason: s.absenceJustifications.reason,
          requestedAt: s.absenceJustifications.requestedAt,
        })
        .from(s.absenceJustifications)
        .where(
          inArray(
            s.absenceJustifications.recordId,
            records.map((r) => r.id),
          ),
        )
        .orderBy(desc(s.absenceJustifications.requestedAt))
    : [];
  const byStudent = new Map(records.map((r) => [r.studentId, r]));
  const latestJustification = new Map<string, (typeof justifications)[number]>();
  for (const j of justifications) if (!latestJustification.has(j.recordId)) latestJustification.set(j.recordId, j);

  const enrolledIds = new Set(students.map((st) => st.studentId));
  const roster = students.map((st) => {
    const r = byStudent.get(st.studentId);
    return {
      studentId: st.studentId,
      studentNumber: st.studentNumber,
      fullName: st.fullName,
      status: (r?.status ?? null) as AttendanceMark | null,
      note: r?.note ?? "",
      justification: r ? (latestJustification.get(r.id) ?? null) : null,
    };
  });
  // Marks of students no longer enrolled stay visible (and counted), never silently dropped.
  const former = records.filter((r) => !enrolledIds.has(r.studentId));

  const actor = sql<string>`(select u.full_name from users u where u.id = "attendance_audit_log"."actor_user_id")`;
  const studentName = sql<string | null>`(select u.full_name from students st join users u on u.id = st.user_id where st.id = "attendance_audit_log"."student_id")`;
  const history = await db
    .select({
      id: s.attendanceAuditLog.id,
      action: s.attendanceAuditLog.action,
      oldValue: s.attendanceAuditLog.oldValue,
      newValue: s.attendanceAuditLog.newValue,
      reason: s.attendanceAuditLog.reason,
      at: s.attendanceAuditLog.createdAt,
      actorName: actor,
      studentName,
    })
    .from(s.attendanceAuditLog)
    .where(and(eq(s.attendanceAuditLog.tenantId, viewer.tenantId), eq(s.attendanceAuditLog.sessionId, sessionId)))
    .orderBy(desc(s.attendanceAuditLog.createdAt));

  const names = await db
    .select({ id: s.users.id, fullName: s.users.fullName })
    .from(s.users)
    .where(
      inArray(
        s.users.id,
        [lesson.createdBy, lesson.submittedBy].filter((x): x is string => !!x),
      ),
    );
  const nameOf = (id: string | null) => names.find((n) => n.id === id)?.fullName ?? null;

  const { mode, reasonRequired } = editMode(access, lesson, policy);
  const editDeadline =
    access === "docente" && lesson.submittedAt && policy.editDays > 0
      ? new Date(lesson.submittedAt.getTime() + policy.editDays * 86_400_000)
      : null;

  return {
    lesson,
    offering: off,
    access,
    policy,
    roster,
    formerCount: former.length,
    history,
    createdByName: nameOf(lesson.createdBy),
    submittedByName: nameOf(lesson.submittedBy),
    mode,
    reasonRequired,
    editDeadline,
    today: todayInLuanda(),
  };
}

export type RollCallInput = {
  /** The lesson's version the marks were made on. */
  version: number;
  marks: { studentId: string; status: AttendanceMark | null; note?: string }[];
  topic?: string;
  /** Required for changes to a submitted lesson. */
  reason?: string;
  /** Submit the draft once every student is marked. */
  submit?: boolean;
};

/**
 * Save a roll call: drafts freely; submitted lessons only with a reason, by the
 * docente within the edit window or by the Secretaria. Returns the new version.
 */
export async function saveRollCall(viewer: Viewer, sessionId: string, input: RollCallInput) {
  const db = await getDb();
  const found = await loadLesson(db, viewer.tenantId, sessionId);
  if (!found) throw new AttendanceError("Aula não encontrada.");
  const { off } = found;
  const access = await accessTo(db, viewer, off);
  if (!access || access === "consulta") {
    throw new AttendanceError("Apenas o docente responsável pela disciplina regista as presenças.");
  }
  const policy = await loadPolicy(db, viewer.tenantId);

  // Validate everything before touching the database.
  const students = await enrolledStudents(db, viewer.tenantId, off.offeringId);
  const enrolled = new Map(students.map((st) => [st.studentId, st]));
  const seen = new Set<string>();
  for (const m of input.marks) {
    if (!enrolled.has(m.studentId)) throw new AttendanceError("Só se marcam estudantes inscritos nesta disciplina.");
    if (seen.has(m.studentId)) throw new AttendanceError("O mesmo estudante aparece duas vezes.");
    seen.add(m.studentId);
    if (m.status !== null && !ATTENDANCE_MARKS.includes(m.status)) throw new AttendanceError("Marcação inválida.");
    if ((m.note ?? "").trim().length > 200) throw new AttendanceError("Cada observação tem no máximo 200 caracteres.");
  }
  const reason = (input.reason ?? "").trim();
  const topic = input.topic === undefined ? undefined : input.topic.trim() || null;
  if (topic && topic.length > 500) throw new AttendanceError("O sumário tem no máximo 500 caracteres.");
  const today = todayInLuanda();

  const result = await db.transaction(async (tx) => {
    // Lock the lesson: concurrent saves queue here, and the version check refuses stale ones.
    const [lesson] = await tx.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.id, sessionId)).for("update");
    if (lesson.version !== input.version) {
      throw new AttendanceError("Esta aula foi alterada entretanto, noutra janela ou por outra pessoa. Recarregue a página e repita as suas alterações.");
    }
    const { mode, reasonRequired } = editMode(access, lesson, policy);
    if (!mode) {
      throw new AttendanceError(
        access === "docente"
          ? "O prazo para corrigir esta aula terminou. Peça a correcção à Secretaria académica."
          : lesson.status === "rascunho"
            ? "Esta aula ainda não foi submetida pelo docente."
            : "Sem permissão para alterar esta aula.",
      );
    }
    const submitting = !!input.submit && lesson.status === "rascunho";
    if (submitting && lesson.sessionDate > today) throw new AttendanceError("Só se submetem aulas que já aconteceram.");

    const existing = await tx.select().from(s.attendanceRecords).where(eq(s.attendanceRecords.sessionId, sessionId));
    const prevBy = new Map(existing.map((r) => [r.studentId, r]));
    const now = new Date();
    const changes: { studentId: string; from: AttendanceMark | null; to: AttendanceMark | null }[] = [];

    for (const m of input.marks) {
      const prev = prevBy.get(m.studentId);
      const note = (m.note ?? "").trim() || null;
      if (m.status === null) {
        if (!prev) continue;
        if (lesson.status === "submetida") throw new AttendanceError("Numa aula submetida, todos os estudantes mantêm uma marcação.");
        await tx.delete(s.attendanceRecords).where(eq(s.attendanceRecords.id, prev.id));
        prevBy.delete(m.studentId);
        continue;
      }
      if (!prev) {
        const [rec] = await tx
          .insert(s.attendanceRecords)
          .values({
            tenantId: viewer.tenantId,
            sessionId,
            offeringId: off.offeringId,
            studentId: m.studentId,
            sessionDate: lesson.sessionDate,
            status: m.status,
            note,
            recordedBy: viewer.userId,
            recordedAt: now,
            updatedBy: viewer.userId,
            updatedAt: now,
          })
          .returning();
        prevBy.set(m.studentId, rec);
        if (lesson.status === "submetida") changes.push({ studentId: m.studentId, from: null, to: m.status });
      } else if (prev.status !== m.status || (prev.note ?? null) !== note) {
        await tx
          .update(s.attendanceRecords)
          .set({ status: m.status, note, updatedBy: viewer.userId, updatedAt: now })
          .where(eq(s.attendanceRecords.id, prev.id));
        if (lesson.status === "submetida" && prev.status !== m.status) {
          changes.push({ studentId: m.studentId, from: prev.status, to: m.status });
        }
      }
    }

    const topicChanged = topic !== undefined && topic !== lesson.topic;
    if (reasonRequired && (changes.length || topicChanged) && reason.length < 5) {
      throw new AttendanceError("Indique o motivo da alteração (pelo menos 5 caracteres). Fica no histórico da aula.");
    }

    if (submitting) {
      const missing = students.filter((st) => !prevBy.has(st.studentId)).length;
      if (missing) {
        throw new AttendanceError(
          missing === 1 ? "Falta marcar 1 estudante antes de submeter." : `Faltam marcar ${missing} estudantes antes de submeter.`,
        );
      }
    }

    // History of everything that happens to a submitted lesson.
    if (changes.length) {
      await tx.insert(s.attendanceAuditLog).values(
        changes.map((c) => ({
          tenantId: viewer.tenantId,
          sessionId,
          studentId: c.studentId,
          action: "alteracao" as const,
          oldValue: c.from,
          newValue: c.to,
          reason,
          actorUserId: viewer.userId,
        })),
      );
    }
    if (topicChanged && lesson.status === "submetida") {
      await tx.insert(s.attendanceAuditLog).values({
        tenantId: viewer.tenantId,
        sessionId,
        action: "dados_aula",
        oldValue: lesson.topic,
        newValue: topic ?? null,
        reason,
        actorUserId: viewer.userId,
      });
    }

    const version = lesson.version + 1;
    await tx
      .update(s.attendanceSessions)
      .set({
        version,
        updatedBy: viewer.userId,
        updatedAt: now,
        ...(topic !== undefined && { topic }),
        ...(submitting && { status: "submetida" as const, submittedAt: now, submittedBy: viewer.userId }),
      })
      .where(eq(s.attendanceSessions.id, sessionId));

    const label = `${off.discipline} (${off.classCode}), aula de ${formatDate(lesson.sessionDate)} às ${hhmm(lesson.startsAt)}`;
    if (submitting) {
      await tx.insert(s.attendanceAuditLog).values({ tenantId: viewer.tenantId, sessionId, action: "submissao", actorUserId: viewer.userId });
      const marks = [...prevBy.values()];
      const tally = ATTENDANCE_MARKS.map((k) => `${marks.filter((r) => r.status === k).length} ${ATTENDANCE_LABEL[k].toLowerCase()}`).join(", ");
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "presenca.aula_submetida",
          entityType: "aula",
          entityId: sessionId,
          summary: `Submeteu as presenças de ${label}: ${tally}`,
        },
        tx,
      );
      await refreshAlerts(tx as unknown as DB, viewer.tenantId, off.offeringId, policy);
    } else if (changes.length || (topicChanged && lesson.status === "submetida")) {
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "presenca.alterada",
          entityType: "aula",
          entityId: sessionId,
          summary: `Corrigiu ${changes.length === 1 ? "1 presença" : `${changes.length} presenças`} de ${label}: ${reason}`,
          metadata: { changes },
        },
        tx,
      );
      // The students whose marks changed are told, and their warnings recomputed.
      for (const c of changes) {
        const st = enrolled.get(c.studentId)!;
        await tx.insert(s.notifications).values({
          tenantId: viewer.tenantId,
          userId: st.userId,
          kind: "presencas",
          title: `Presença corrigida em ${off.discipline}`,
          body: `Aula de ${formatDate(lesson.sessionDate)}: ${c.from ? ATTENDANCE_LABEL[c.from] : "sem marcação"} → ${c.to ? ATTENDANCE_LABEL[c.to] : "sem marcação"}. Motivo: ${reason}`,
          href: `/estudante/presencas/${off.offeringId}`,
        });
      }
      if (changes.length) {
        await refreshAlerts(
          tx as unknown as DB,
          viewer.tenantId,
          off.offeringId,
          policy,
          changes.map((c) => c.studentId),
        );
      }
    }
    return { version, submitted: submitting, corrected: changes.length };
  });
  return result;
}

/** The docente fixes the date or times of a draft (e.g. opened on the wrong day). */
export async function updateDraftLesson(viewer: Viewer, sessionId: string, version: number, input: LessonInput) {
  const db = await getDb();
  const found = await loadLesson(db, viewer.tenantId, sessionId);
  if (!found) throw new AttendanceError("Aula não encontrada.");
  const { off } = found;
  if ((await accessTo(db, viewer, off)) !== "docente") {
    throw new AttendanceError("Apenas o docente responsável pela disciplina altera esta aula.");
  }
  const lesson = parseLesson(input, off, todayInLuanda());
  const slot = await matchSlot(db, viewer.tenantId, off.offeringId, lesson.date, lesson.startsAt);
  await assertLessonDay(db, viewer.tenantId, off, lesson.date, slot);
  try {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.id, sessionId)).for("update");
      if (row.version !== version) throw new AttendanceError("Esta aula foi alterada entretanto. Recarregue a página.");
      if (row.status !== "rascunho") throw new AttendanceError("A data e o horário de uma aula submetida já não se alteram.");
      await tx
        .update(s.attendanceSessions)
        .set({
          sessionDate: lesson.date,
          startsAt: lesson.startsAt,
          endsAt: lesson.endsAt,
          kind: lesson.kind,
          topic: lesson.topic,
          scheduleEntryId: slot?.id ?? null,
          version: row.version + 1,
          updatedBy: viewer.userId,
          updatedAt: new Date(),
        })
        .where(eq(s.attendanceSessions.id, sessionId));
      await tx.update(s.attendanceRecords).set({ sessionDate: lesson.date }).where(eq(s.attendanceRecords.sessionId, sessionId));
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicateLesson(lesson.date, lesson.startsAt);
    throw e;
  }
}

/**
 * The docente throws away a draft (a lesson that did not take place, or was
 * opened twice). Submitted lessons are never deleted. The activity log keeps
 * a line saying so.
 */
export async function discardDraftLesson(viewer: Viewer, sessionId: string) {
  const db = await getDb();
  const found = await loadLesson(db, viewer.tenantId, sessionId);
  if (!found) throw new AttendanceError("Aula não encontrada.");
  const { off } = found;
  if ((await accessTo(db, viewer, off)) !== "docente") {
    throw new AttendanceError("Apenas o docente responsável pela disciplina elimina rascunhos.");
  }
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.id, sessionId)).for("update");
    if (row.status !== "rascunho") throw new AttendanceError("Uma aula submetida não se elimina; corrija-a com motivo.");
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.attendanceRecords)
      .where(eq(s.attendanceRecords.sessionId, sessionId));
    await tx.delete(s.attendanceRecords).where(eq(s.attendanceRecords.sessionId, sessionId));
    await tx.delete(s.attendanceAuditLog).where(eq(s.attendanceAuditLog.sessionId, sessionId));
    await tx.delete(s.attendanceSessions).where(eq(s.attendanceSessions.id, sessionId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "presenca.rascunho_eliminado",
        summary: `Eliminou o rascunho da aula de ${formatDate(row.sessionDate)} às ${hhmm(row.startsAt)} de ${off.discipline} (${off.classCode}), com ${n} ${n === 1 ? "marcação" : "marcações"}`,
      },
      tx,
    );
  });
  return off.offeringId;
}

/* ───────────────────────── Student ───────────────────────── */

async function studentOf(db: DB, viewer: Viewer) {
  if (viewer.role !== "student") return null;
  const [row] = await db
    .select({ studentId: s.students.id })
    .from(s.students)
    .where(and(eq(s.students.tenantId, viewer.tenantId), eq(s.students.userId, viewer.userId)));
  return row ?? null;
}

/** The signed-in student's attendance this semester, per discipline. Only submitted lessons count. */
export async function getMyAttendance(viewer: Viewer) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!me) return null;
  const policy = await loadPolicy(db, viewer.tenantId);
  const offerings = await db
    .select({
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      semester: s.semesters.label,
      semesterEnd: s.semesters.endsOn,
    })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.studentId, me.studentId),
        eq(s.semesters.isCurrent, true),
      ),
    )
    .orderBy(asc(s.disciplines.name));
  const counts = await submittedCounts(
    db,
    viewer.tenantId,
    offerings.map((o) => o.offeringId),
    [me.studentId],
  );
  const admitted = await admittedDespiteAbsences(
    db,
    viewer.tenantId,
    offerings.map((o) => o.offeringId),
  );
  const ahead = await lessonsAheadFor(db, viewer.tenantId, offerings);
  const rows = offerings.map((o) => {
    const summary = summarise(counts.get(`${o.offeringId}:${me.studentId}`) ?? NO_ATTENDANCE, policy);
    const next = ahead.get(o.offeringId);
    return {
      ...o,
      summary,
      admitted: admitted.has(`${o.offeringId}:${me.studentId}`),
      // How many more lessons may be missed by the end; null without a timetable.
      allowance: next ? { ...absenceAllowance(summary, next.ahead, policy), until: next.until } : null,
    };
  });
  const [{ pending }] = await db
    .select({ pending: sql<number>`count(*)::int` })
    .from(s.absenceJustifications)
    .where(
      and(
        eq(s.absenceJustifications.tenantId, viewer.tenantId),
        eq(s.absenceJustifications.studentId, me.studentId),
        eq(s.absenceJustifications.status, "pendente"),
      ),
    );
  return {
    policy,
    semester: offerings[0]?.semester ?? null,
    rows,
    overall: summariseOverall(rows.map((r) => r.summary)),
    pendingJustifications: pending,
  };
}

/** The student's lesson-by-lesson history in one discipline. Null unless they are enrolled in it. */
export async function getMyOfferingAttendance(viewer: Viewer, offeringId: string) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!me || !UUID.test(offeringId)) return null;
  const [enrolment] = await db
    .select({ id: s.offeringEnrollments.id })
    .from(s.offeringEnrollments)
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.offeringId, offeringId),
        eq(s.offeringEnrollments.studentId, me.studentId),
      ),
    );
  if (!enrolment) return null;
  const off = await loadOffering(db, viewer.tenantId, offeringId);
  if (!off) return null;
  const policy = await loadPolicy(db, viewer.tenantId);

  // This turma's lessons, and those of another turma whose marks came along when the student changed turma.
  const lessons = await db
    .select({
      sessionId: s.attendanceSessions.id,
      sessionDate: s.attendanceSessions.sessionDate,
      startsAt: s.attendanceSessions.startsAt,
      endsAt: s.attendanceSessions.endsAt,
      kind: s.attendanceSessions.kind,
      topic: s.attendanceSessions.topic,
      recordId: s.attendanceRecords.id,
      status: s.attendanceRecords.status,
      note: s.attendanceRecords.note,
      fromClass: sql<string | null>`case when ${s.attendanceSessions.offeringId} <> ${offeringId} then (select cg.code from offerings o join class_groups cg on cg.id = o.class_group_id where o.id = ${s.attendanceSessions.offeringId}) end`,
    })
    .from(s.attendanceSessions)
    .leftJoin(
      s.attendanceRecords,
      and(eq(s.attendanceRecords.sessionId, s.attendanceSessions.id), eq(s.attendanceRecords.studentId, me.studentId)),
    )
    .where(
      and(
        eq(s.attendanceSessions.tenantId, viewer.tenantId),
        or(eq(s.attendanceSessions.offeringId, offeringId), eq(s.attendanceRecords.offeringId, offeringId)),
        eq(s.attendanceSessions.status, "submetida"),
      ),
    )
    .orderBy(desc(s.attendanceSessions.sessionDate), desc(s.attendanceSessions.startsAt));

  const recordIds = lessons.map((l) => l.recordId).filter((x): x is string => !!x);
  const requests = recordIds.length
    ? await db
        .select({
          id: s.absenceJustifications.id,
          recordId: s.absenceJustifications.recordId,
          status: s.absenceJustifications.status,
          reason: s.absenceJustifications.reason,
          reviewNote: s.absenceJustifications.reviewNote,
          requestedAt: s.absenceJustifications.requestedAt,
          reviewedAt: s.absenceJustifications.reviewedAt,
        })
        .from(s.absenceJustifications)
        .where(and(eq(s.absenceJustifications.studentId, me.studentId), inArray(s.absenceJustifications.recordId, recordIds)))
        .orderBy(desc(s.absenceJustifications.requestedAt))
    : [];
  const latest = new Map<string, (typeof requests)[number]>();
  for (const r of requests) if (!latest.has(r.recordId)) latest.set(r.recordId, r);
  const documents = await filesOf(db, viewer.tenantId, [...latest.values()].map((r) => r.id));

  const counts = await submittedCounts(db, viewer.tenantId, [offeringId], [me.studentId]);
  const admitted = await admittedDespiteAbsences(db, viewer.tenantId, [offeringId]);
  const summary = summarise(counts.get(`${offeringId}:${me.studentId}`) ?? NO_ATTENDANCE, policy);
  const next = (await lessonsAheadFor(db, viewer.tenantId, [{ offeringId, semesterEnd: off.semesterEnd }])).get(offeringId);
  return {
    offering: { discipline: off.discipline, code: off.code, classCode: off.classCode, semester: off.semester, lecturerName: off.lecturerName },
    policy,
    summary,
    allowance: next ? { ...absenceAllowance(summary, next.ahead, policy), until: next.until } : null,
    admitted: admitted.has(`${offeringId}:${me.studentId}`),
    lessons: lessons.map((l) => {
      const found = l.recordId ? (latest.get(l.recordId) ?? null) : null;
      const request = found ? { ...found, files: documents.get(found.id) ?? [] } : null;
      return {
        ...l,
        request,
        mayRequest: l.status === "falta" && (!request || request.status === "recusada"),
      };
    }),
  };
}

/** Staff who decide justification requests for a course: `presencas.gerir` with an âmbito that covers it. */
async function reviewersFor(db: DB, tenantId: string, courseId: string, facultyId: string) {
  const users = await db
    .select({
      id: s.users.id,
      role: s.users.role,
      grants: s.users.grants,
      scopeFacultyId: s.users.scopeFacultyId,
      scopeCourseId: s.users.scopeCourseId,
    })
    .from(s.users)
    .where(
      and(
        eq(s.users.tenantId, tenantId),
        eq(s.users.status, "activo"),
        ne(s.users.role, "student"),
        or(
          and(isNull(s.users.scopeFacultyId), isNull(s.users.scopeCourseId)),
          eq(s.users.scopeCourseId, courseId),
          eq(s.users.scopeFacultyId, facultyId),
        ),
      ),
    );
  // The administrator holds every permission; notify the Secretaria, not them, when both exist.
  const reviewers = users.filter((u) => can(u, "presencas.gerir"));
  const secretaria = reviewers.filter((u) => u.role !== "institution_admin");
  return secretaria.length ? secretaria : reviewers;
}

/* ───────────────────────── Justification documents ───────────────────────── */

type Upload = { fileName: string; mimeType: UploadType; sizeBytes: number; sha256: string; content: Uint8Array };

/**
 * The documents chosen in a form, read and checked: PDF, JPEG or PNG by their
 * own bytes, each within the size limit, at most `room` of them. An empty
 * file input sends an empty file (named "" or "undefined", depending on the
 * browser and how the form was sent): empty files are ignored, and the form
 * itself warns about one chosen by mistake.
 */
export async function readUploads(files: File[], room = MAX_FILES): Promise<Upload[]> {
  const chosen = files.filter((f) => f && f.size > 0);
  if (chosen.length > room) {
    throw new AttendanceError(
      room === MAX_FILES ? `Junte no máximo ${MAX_FILES} documentos.` : `Este pedido já tem documentos: pode juntar mais ${room === 1 ? "1" : room} (no máximo ${MAX_FILES}).`,
    );
  }
  const total = chosen.reduce((n, f) => n + f.size, 0);
  if (total > MAX_UPLOAD_BYTES) throw new AttendanceError(`Os documentos somam ${formatBytes(total)}; de cada vez, o máximo é ${formatBytes(MAX_UPLOAD_BYTES)}.`);
  const out: Upload[] = [];
  for (const f of chosen) {
    if (f.size > MAX_FILE_BYTES) throw new AttendanceError(`${f.name}: tem ${formatBytes(f.size)}; o máximo é ${formatBytes(MAX_FILE_BYTES)}.`);
    const content = new Uint8Array(await f.arrayBuffer());
    const type = sniffUpload(content);
    if (!type) throw new AttendanceError(`${f.name}: só se aceitam PDF, JPEG ou PNG.`);
    out.push({
      fileName: cleanFileName(f.name, type),
      mimeType: type,
      sizeBytes: content.byteLength,
      sha256: createHash("sha256").update(content).digest("hex"),
      content,
    });
  }
  return out;
}

const fileColumns = {
  id: s.justificationFiles.id,
  justificationId: s.justificationFiles.justificationId,
  fileName: s.justificationFiles.fileName,
  mimeType: s.justificationFiles.mimeType,
  sizeBytes: s.justificationFiles.sizeBytes,
};

/** The documents of some requests (without their content), oldest first, by request. */
async function filesOf(db: Pick<DB, "select">, tenantId: string, justificationIds: string[]) {
  const by = new Map<string, { id: string; fileName: string; mimeType: UploadType; sizeBytes: number }[]>();
  if (!justificationIds.length) return by;
  const rows = await db
    .select(fileColumns)
    .from(s.justificationFiles)
    .where(and(eq(s.justificationFiles.tenantId, tenantId), inArray(s.justificationFiles.justificationId, justificationIds)))
    .orderBy(asc(s.justificationFiles.createdAt), asc(s.justificationFiles.fileName));
  for (const { justificationId, ...f } of rows) by.set(justificationId, [...(by.get(justificationId) ?? []), f]);
  return by;
}

/** The student's own request still to be decided, locked for the change. */
async function myPendingRequest(tx: Pick<DB, "select">, viewer: Viewer, studentId: string, justificationId: string) {
  if (!UUID.test(justificationId)) throw new AttendanceError("Pedido não encontrado.");
  const [j] = await tx
    .select({ id: s.absenceJustifications.id, status: s.absenceJustifications.status })
    .from(s.absenceJustifications)
    .where(
      and(
        eq(s.absenceJustifications.id, justificationId),
        eq(s.absenceJustifications.tenantId, viewer.tenantId),
        eq(s.absenceJustifications.studentId, studentId),
      ),
    )
    .for("update");
  if (!j) throw new AttendanceError("Pedido não encontrado.");
  if (j.status !== "pendente") throw new AttendanceError("Este pedido já foi decidido: os documentos ficam como estão.");
  return j;
}

/** The student adds documents to a request still to be decided (the atestado arrived later). Returns how many. */
export async function addJustificationFiles(viewer: Viewer, justificationId: string, files: File[]) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!me) throw new AttendanceError("Pedido não encontrado.");
  const fresh = files.filter((f) => f && f.size > 0);
  if (!fresh.length) throw new AttendanceError("Escolha o documento a juntar.");
  return db.transaction(async (tx) => {
    const j = await myPendingRequest(tx, viewer, me.studentId, justificationId);
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.justificationFiles)
      .where(eq(s.justificationFiles.justificationId, j.id));
    if (n >= MAX_FILES) throw new AttendanceError(`Este pedido já tem ${MAX_FILES} documentos, o máximo. Retire um para juntar outro.`);
    const uploads = await readUploads(fresh, MAX_FILES - n);
    await tx.insert(s.justificationFiles).values(uploads.map((u) => ({ tenantId: viewer.tenantId, justificationId: j.id, uploadedBy: viewer.userId, ...u })));
    return uploads.length;
  });
}

/** The student takes back a document from a request still to be decided. */
export async function removeJustificationFile(viewer: Viewer, fileId: string) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!me || !UUID.test(fileId)) throw new AttendanceError("Documento não encontrado.");
  await db.transaction(async (tx) => {
    const [f] = await tx
      .select({ id: s.justificationFiles.id, justificationId: s.justificationFiles.justificationId })
      .from(s.justificationFiles)
      .where(and(eq(s.justificationFiles.id, fileId), eq(s.justificationFiles.tenantId, viewer.tenantId)));
    if (!f) throw new AttendanceError("Documento não encontrado.");
    await myPendingRequest(tx, viewer, me.studentId, f.justificationId);
    await tx.delete(s.justificationFiles).where(eq(s.justificationFiles.id, f.id));
  });
}

/**
 * One document, to open: for the student who sent it, and for staff who
 * decide justifications (`presencas.gerir`) within their âmbito, whose
 * opening it goes to the activity log. Null for anyone else.
 */
export async function getJustificationFile(viewer: Viewer, fileId: string) {
  if (!UUID.test(fileId)) return null;
  const db = await getDb();
  const [f] = await db
    .select({
      fileName: s.justificationFiles.fileName,
      mimeType: s.justificationFiles.mimeType,
      content: s.justificationFiles.content,
      justificationId: s.justificationFiles.justificationId,
      studentId: s.absenceJustifications.studentId,
      offeringId: s.attendanceRecords.offeringId,
      sessionDate: s.attendanceRecords.sessionDate,
    })
    .from(s.justificationFiles)
    .innerJoin(s.absenceJustifications, eq(s.absenceJustifications.id, s.justificationFiles.justificationId))
    .innerJoin(s.attendanceRecords, eq(s.attendanceRecords.id, s.absenceJustifications.recordId))
    .where(and(eq(s.justificationFiles.id, fileId), eq(s.justificationFiles.tenantId, viewer.tenantId)));
  if (!f) return null;
  if (viewer.role === "student") {
    const me = await studentOf(db, viewer);
    return me?.studentId === f.studentId ? f : null;
  }
  if (!can(viewer, "presencas.gerir")) return null;
  const off = await loadOffering(db, viewer.tenantId, f.offeringId);
  if (!off || !(await isCourseInScope(viewer, off.courseId, db))) return null;
  const [who] = await db
    .select({ fullName: s.users.fullName, number: s.students.studentNumber })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(eq(s.students.id, f.studentId));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "presenca.documento_consultado",
    entityType: "justificacao",
    entityId: f.justificationId,
    summary: `Abriu um documento da justificação de ${who.fullName} (${who.number}) em ${off.discipline}, aula de ${formatDate(f.sessionDate)}`,
  });
  return f;
}


/** The student asks for an absence to be justified, with up to three documents. */
export async function requestJustification(viewer: Viewer, recordId: string, reason: string, files: File[] = []) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!me || !UUID.test(recordId)) throw new AttendanceError("Falta não encontrada.");
  const text = reason.trim();
  if (text.length < 10) throw new AttendanceError("Explique o motivo da falta (pelo menos 10 caracteres).");
  if (text.length > 1000) throw new AttendanceError("O motivo tem no máximo 1000 caracteres.");
  const uploads = await readUploads(files);

  const [row] = await db
    .select({ record: s.attendanceRecords, lessonStatus: s.attendanceSessions.status })
    .from(s.attendanceRecords)
    .innerJoin(s.attendanceSessions, eq(s.attendanceSessions.id, s.attendanceRecords.sessionId))
    .where(
      and(
        eq(s.attendanceRecords.id, recordId),
        eq(s.attendanceRecords.tenantId, viewer.tenantId),
        eq(s.attendanceRecords.studentId, me.studentId),
      ),
    );
  if (!row || row.lessonStatus !== "submetida") throw new AttendanceError("Falta não encontrada.");
  if (row.record.status !== "falta") throw new AttendanceError("Só se pede justificação de faltas.");
  const off = (await loadOffering(db, viewer.tenantId, row.record.offeringId))!;

  try {
    await db.transaction(async (tx) => {
      const [accepted] = await tx
        .select({ id: s.absenceJustifications.id })
        .from(s.absenceJustifications)
        .where(and(eq(s.absenceJustifications.recordId, recordId), eq(s.absenceJustifications.status, "aceite")));
      if (accepted) throw new AttendanceError("Esta falta já foi justificada.");
      const [request] = await tx
        .insert(s.absenceJustifications)
        .values({ tenantId: viewer.tenantId, recordId, studentId: me.studentId, reason: text })
        .returning({ id: s.absenceJustifications.id });
      if (uploads.length) {
        await tx.insert(s.justificationFiles).values(uploads.map((u) => ({ tenantId: viewer.tenantId, justificationId: request.id, uploadedBy: viewer.userId, ...u })));
      }
      await tx.insert(s.attendanceAuditLog).values({
        tenantId: viewer.tenantId,
        sessionId: row.record.sessionId,
        studentId: me.studentId,
        action: "justificacao",
        newValue: "pedido",
        reason: text,
        actorUserId: viewer.userId,
      });
      const reviewers = await reviewersFor(tx as unknown as DB, viewer.tenantId, off.courseId, off.facultyId);
      if (reviewers.length) {
        await tx.insert(s.notifications).values(
          reviewers.map((r) => ({
            tenantId: viewer.tenantId,
            userId: r.id,
            kind: "presencas" as const,
            title: "Pedido de justificação de falta",
            body: `${viewer.fullName}, ${off.discipline} (${off.classCode}), aula de ${formatDate(row.record.sessionDate)}.${
              uploads.length ? ` Com ${uploads.length === 1 ? "um documento" : `${uploads.length} documentos`}.` : ""
            }`,
            href: "/academico/presencas/justificacoes",
          })),
        );
      }
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AttendanceError("Já tem um pedido em análise para esta falta.");
    throw e;
  }
}

/* ───────────────────────── Secretaria ───────────────────────── */

function assertMayView(viewer: Viewer) {
  if (!canAny(viewer, VIEW_PERMISSIONS)) throw new AttendanceError("Sem permissão para consultar presenças.");
}

/** Justification requests within the viewer's âmbito: open ones first (oldest first), then the latest decisions. */
export async function listJustifications(viewer: Viewer, status: "pendente" | "decididos" = "pendente") {
  assertMayView(viewer);
  const db = await getDb();
  const reviewer = sql<string | null>`(select u.full_name from users u where u.id = "absence_justifications"."reviewed_by")`;
  const rows = await db
    .select({
      id: s.absenceJustifications.id,
      status: s.absenceJustifications.status,
      reason: s.absenceJustifications.reason,
      requestedAt: s.absenceJustifications.requestedAt,
      reviewedAt: s.absenceJustifications.reviewedAt,
      reviewNote: s.absenceJustifications.reviewNote,
      reviewerName: reviewer,
      sessionId: s.attendanceSessions.id,
      sessionDate: s.attendanceSessions.sessionDate,
      startsAt: s.attendanceSessions.startsAt,
      markNow: s.attendanceRecords.status,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      offeringId: s.offerings.id,
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      studentName: s.users.fullName,
    })
    .from(s.absenceJustifications)
    .innerJoin(s.attendanceRecords, eq(s.attendanceRecords.id, s.absenceJustifications.recordId))
    .innerJoin(s.attendanceSessions, eq(s.attendanceSessions.id, s.attendanceRecords.sessionId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.attendanceRecords.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.students, eq(s.students.id, s.absenceJustifications.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(
      and(
        eq(s.absenceJustifications.tenantId, viewer.tenantId),
        status === "pendente" ? eq(s.absenceJustifications.status, "pendente") : ne(s.absenceJustifications.status, "pendente"),
        courseInScope(viewer, s.disciplines.courseId),
      ),
    )
    .orderBy(status === "pendente" ? asc(s.absenceJustifications.requestedAt) : desc(s.absenceJustifications.reviewedAt))
    .limit(200);
  const documents = await filesOf(
    db,
    viewer.tenantId,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({ ...r, files: documents.get(r.id) ?? [] }));
}

/** Accept or refuse a justification request. Accepting turns the falta into a justified absence, in the history. */
export async function reviewJustification(viewer: Viewer, justificationId: string, decision: "aceite" | "recusada", note: string) {
  if (!can(viewer, "presencas.gerir")) throw new AttendanceError("Sem permissão para decidir justificações.");
  if (decision !== "aceite" && decision !== "recusada") throw new AttendanceError("Decisão inválida.");
  if (!UUID.test(justificationId)) throw new AttendanceError("Pedido não encontrado.");
  const text = note.trim();
  if (decision === "recusada" && text.length < 5) throw new AttendanceError("Explique ao estudante porque recusa (pelo menos 5 caracteres).");
  if (text.length > 500) throw new AttendanceError("A observação tem no máximo 500 caracteres.");

  const db = await getDb();
  const [found] = await db
    .select({ justification: s.absenceJustifications, record: s.attendanceRecords })
    .from(s.absenceJustifications)
    .innerJoin(s.attendanceRecords, eq(s.attendanceRecords.id, s.absenceJustifications.recordId))
    .where(and(eq(s.absenceJustifications.id, justificationId), eq(s.absenceJustifications.tenantId, viewer.tenantId)));
  if (!found) throw new AttendanceError("Pedido não encontrado.");
  const off = (await loadOffering(db, viewer.tenantId, found.record.offeringId))!;
  if (!(await isCourseInScope(viewer, off.courseId, db))) throw new AttendanceError("Este pedido está fora do seu âmbito.");
  const policy = await loadPolicy(db, viewer.tenantId);

  await db.transaction(async (tx) => {
    const [j] = await tx.select().from(s.absenceJustifications).where(eq(s.absenceJustifications.id, justificationId)).for("update");
    if (j.status !== "pendente") throw new AttendanceError("Este pedido já foi decidido.");
    const now = new Date();
    await tx
      .update(s.absenceJustifications)
      .set({ status: decision, reviewedBy: viewer.userId, reviewedAt: now, reviewNote: text || null })
      .where(eq(s.absenceJustifications.id, justificationId));

    const [record] = await tx.select().from(s.attendanceRecords).where(eq(s.attendanceRecords.id, j.recordId)).for("update");
    const turnsJustified = decision === "aceite" && record.status === "falta";
    if (turnsJustified) {
      await tx
        .update(s.attendanceRecords)
        .set({ status: "justificada", updatedBy: viewer.userId, updatedAt: now })
        .where(eq(s.attendanceRecords.id, record.id));
    }
    await tx.insert(s.attendanceAuditLog).values({
      tenantId: viewer.tenantId,
      sessionId: record.sessionId,
      studentId: record.studentId,
      action: "justificacao",
      oldValue: turnsJustified ? "falta" : null,
      newValue: decision === "aceite" ? (turnsJustified ? "justificada" : "aceite") : "recusada",
      reason: text || null,
      actorUserId: viewer.userId,
    });
    await tx
      .update(s.attendanceSessions)
      .set({ version: sql`${s.attendanceSessions.version} + 1`, updatedAt: now })
      .where(eq(s.attendanceSessions.id, record.sessionId));

    const [student] = await tx
      .select({ userId: s.students.userId, fullName: s.users.fullName, number: s.students.studentNumber })
      .from(s.students)
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .where(eq(s.students.id, record.studentId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: decision === "aceite" ? "presenca.justificacao_aceite" : "presenca.justificacao_recusada",
        entityType: "aula",
        entityId: record.sessionId,
        summary: `${decision === "aceite" ? "Aceitou" : "Recusou"} a justificação de ${student.fullName} (${student.number}) em ${off.discipline}, aula de ${formatDate(record.sessionDate)}`,
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: student.userId,
      kind: "presencas",
      title: decision === "aceite" ? "Falta justificada" : "Justificação recusada",
      body:
        decision === "aceite"
          ? `A falta de ${formatDate(record.sessionDate)} em ${off.discipline} passou a justificada e deixa de contar.${text ? ` ${text}` : ""}`
          : `O pedido para a falta de ${formatDate(record.sessionDate)} em ${off.discipline} foi recusado: ${text}`,
      href: `/estudante/presencas/${off.offeringId}`,
    });
    if (turnsJustified) await refreshAlerts(tx as unknown as DB, viewer.tenantId, off.offeringId, policy, [record.studentId]);
  });
}

export type OverviewFilters = {
  q?: string;
  facultyId?: string;
  courseId?: string;
  classGroupId?: string;
  offeringId?: string;
  /** "risco": warning or below the minimum; "limite": below the minimum only. */
  risk?: "todos" | "risco" | "limite";
};

/**
 * Attendance of every student in every offering of the current semester, within
 * the viewer's âmbito and the filters, worst first. Also the filter options and
 * the totals for the head of the page.
 */
export async function getAttendanceOverview(viewer: Viewer, filters: OverviewFilters = {}) {
  assertMayView(viewer);
  const db = await getDb();
  const policy = await loadPolicy(db, viewer.tenantId);
  const id = (v?: string) => (v && UUID.test(v) ? v : undefined);
  const f = {
    facultyId: id(filters.facultyId),
    courseId: id(filters.courseId),
    classGroupId: id(filters.classGroupId),
    offeringId: id(filters.offeringId),
  };

  const offerings = await db
    .select({
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      classGroupId: s.classGroups.id,
      classCode: s.classGroups.code,
      courseId: s.courses.id,
      course: s.courses.name,
      facultyId: s.faculties.id,
      faculty: s.faculties.name,
      lecturerName: s.users.fullName,
      semester: s.semesters.label,
      semesterEnd: s.semesters.endsOn,
    })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.offerings.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true), courseInScope(viewer, s.courses.id)))
    .orderBy(asc(s.faculties.name), asc(s.courses.name), asc(s.classGroups.code), asc(s.disciplines.name));

  // Options narrow as the filters above them are chosen.
  const options = {
    faculties: uniqueBy(offerings, "facultyId").map((o) => ({ id: o.facultyId, label: o.faculty })),
    courses: uniqueBy(
      offerings.filter((o) => !f.facultyId || o.facultyId === f.facultyId),
      "courseId",
    ).map((o) => ({ id: o.courseId, label: o.course })),
    classGroups: uniqueBy(
      offerings.filter((o) => (!f.facultyId || o.facultyId === f.facultyId) && (!f.courseId || o.courseId === f.courseId)),
      "classGroupId",
    ).map((o) => ({ id: o.classGroupId, label: o.classCode })),
    offerings: offerings
      .filter(
        (o) =>
          (!f.facultyId || o.facultyId === f.facultyId) &&
          (!f.courseId || o.courseId === f.courseId) &&
          (!f.classGroupId || o.classGroupId === f.classGroupId),
      )
      .map((o) => ({ id: o.offeringId, label: `${o.discipline} · ${o.classCode}` })),
  };

  const chosen = offerings.filter(
    (o) =>
      (!f.facultyId || o.facultyId === f.facultyId) &&
      (!f.courseId || o.courseId === f.courseId) &&
      (!f.classGroupId || o.classGroupId === f.classGroupId) &&
      (!f.offeringId || o.offeringId === f.offeringId),
  );
  const ids = chosen.map((o) => o.offeringId);
  const offeringBy = new Map(chosen.map((o) => [o.offeringId, o]));

  const enrolments = ids.length
    ? await db
        .select({
          offeringId: s.offeringEnrollments.offeringId,
          studentId: s.students.id,
          studentNumber: s.students.studentNumber,
          fullName: s.users.fullName,
        })
        .from(s.offeringEnrollments)
        .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
        .innerJoin(s.users, eq(s.users.id, s.students.userId))
        .where(and(eq(s.offeringEnrollments.tenantId, viewer.tenantId), inArray(s.offeringEnrollments.offeringId, ids)))
    : [];
  const counts = await submittedCounts(db, viewer.tenantId, ids);
  const admitted = await admittedDespiteAbsences(db, viewer.tenantId, ids);
  const ahead = await lessonsAheadFor(db, viewer.tenantId, chosen);
  const lessons = ids.length
    ? await db
        .select({
          submitted: sql<number>`count(*) filter (where ${s.attendanceSessions.status} = 'submetida')::int`,
          drafts: sql<number>`count(*) filter (where ${s.attendanceSessions.status} = 'rascunho')::int`,
        })
        .from(s.attendanceSessions)
        .where(and(eq(s.attendanceSessions.tenantId, viewer.tenantId), inArray(s.attendanceSessions.offeringId, ids)))
    : [{ submitted: 0, drafts: 0 }];
  const [{ pending }] = await db
    .select({ pending: sql<number>`count(*)::int` })
    .from(s.absenceJustifications)
    .innerJoin(s.attendanceRecords, eq(s.attendanceRecords.id, s.absenceJustifications.recordId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.attendanceRecords.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .where(
      and(
        eq(s.absenceJustifications.tenantId, viewer.tenantId),
        eq(s.absenceJustifications.status, "pendente"),
        courseInScope(viewer, s.disciplines.courseId),
      ),
    );

  const all = enrolments.map((e) => {
    const o = offeringBy.get(e.offeringId)!;
    const summary = summarise(counts.get(`${e.offeringId}:${e.studentId}`) ?? NO_ATTENDANCE, policy);
    const next = ahead.get(e.offeringId);
    return {
      ...e,
      discipline: o.discipline,
      code: o.code,
      classCode: o.classCode,
      course: o.course,
      lecturerName: o.lecturerName,
      summary,
      // How many more lessons may be missed by the end; null without a timetable.
      allowance: next ? { ...absenceAllowance(summary, next.ahead, policy), until: next.until } : null,
      // Admitted to the exam by the Secretaria despite the absences.
      admitted: admitted.has(`${e.offeringId}:${e.studentId}`),
    };
  });

  const q = fold(filters.q ?? "");
  const risk = filters.risk ?? "todos";
  const order = { limite: 0, aviso: 1, regular: 2 } as const;
  const rows = all
    .filter((r) => !q || fold(r.fullName).includes(q) || r.studentNumber.includes(q))
    .filter((r) => risk === "todos" || (risk === "limite" ? r.summary.standing === "limite" : r.summary.standing !== "regular"))
    .sort(
      (a, b) =>
        order[a.summary.standing] - order[b.summary.standing] ||
        (a.summary.rate ?? 1) - (b.summary.rate ?? 1) ||
        a.fullName.localeCompare(b.fullName, "pt") ||
        a.discipline.localeCompare(b.discipline, "pt"),
    );

  const overall = summariseOverall(all.map((r) => r.summary));
  return {
    policy,
    semester: offerings[0]?.semester ?? null,
    options,
    filters: { ...f, q: filters.q?.trim() ?? "", risk },
    rows,
    stats: {
      students: new Set(all.map((r) => r.studentId)).size,
      offerings: chosen.length,
      lessons: lessons[0]?.submitted ?? 0,
      drafts: lessons[0]?.drafts ?? 0,
      belowMinimum: all.filter((r) => r.summary.standing === "limite").length,
      warning: all.filter((r) => r.summary.standing === "aviso").length,
      absenceRate: overall.total ? overall.effectiveAbsences / overall.total : null,
      pendingJustifications: pending,
    },
  };
}

function uniqueBy<T, K extends keyof T>(items: T[], key: K) {
  const seen = new Set<T[K]>();
  return items.filter((i) => (seen.has(i[key]) ? false : (seen.add(i[key]), true)));
}

export type OverviewRow = Awaited<ReturnType<typeof getAttendanceOverview>>["rows"][number];
export type LessonDetail = NonNullable<Awaited<ReturnType<typeof getLesson>>>;
export type { AttendanceSummary };

/** Overview filters from a page's or the CSV route's query string. */
export function overviewFilters(params: Record<string, string | string[] | undefined> | URLSearchParams): OverviewFilters {
  const get = (k: string) => {
    const v = params instanceof URLSearchParams ? params.get(k) : params[k];
    return (Array.isArray(v) ? v[0] : v) ?? undefined;
  };
  const risk = get("risco");
  return {
    q: get("q")?.slice(0, 100),
    facultyId: get("faculdade"),
    courseId: get("curso"),
    classGroupId: get("turma"),
    offeringId: get("disciplina"),
    risk: risk === "risco" || risk === "limite" ? risk : "todos",
  };
}

/** The same filters back as a query string, for links (CSV, toggles). */
export function overviewQuery(f: OverviewFilters, patch: Record<string, string | undefined> = {}) {
  const q = new URLSearchParams();
  const entries: Record<string, string | undefined> = {
    q: f.q || undefined,
    faculdade: f.facultyId,
    curso: f.courseId,
    turma: f.classGroupId,
    disciplina: f.offeringId,
    risco: !f.risk || f.risk === "todos" ? undefined : f.risk,
    ...patch,
  };
  for (const [k, v] of Object.entries(entries)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}
