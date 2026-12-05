import "server-only";
import { and, asc, eq, gte, inArray, ne, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema as s, type DB } from "@/db";
import { hhmm } from "@/lib/attendance";
import { clashesAmong, overlaps } from "@/lib/timetable";

/**
 * A student's own clashes: two tests, or two weekly lessons, at the same time.
 *
 * A turma's tests can't overlap, and neither can its lessons (see
 * `timetable.ts`), but a student who also takes a disciplina with another
 * turma (one still owed from an earlier year) follows two timetables. Those
 * clashes are shown, not refused: the other turma's students need the date
 * too, and the Secretaria decides what to move. They show on the turma's
 * tests, on the student's page and in the student's own timetable.
 */

/**
 * Whether a student sits a test: everyone enrolled in the disciplina for the
 * época normal; for a recurso or época especial, only those admitted to its
 * pauta once it is open (until then, anyone enrolled may be).
 */
export const sitsExam = (exam: { offeringId: SQLWrapper; epoch: SQLWrapper }, studentId: SQLWrapper | string) => sql`(${exam.epoch} = 'normal'
  or not exists (select 1 from grade_sheets gs where gs.offering_id = ${exam.offeringId} and gs.epoch = ${exam.epoch})
  or exists (select 1 from grade_sheets gs join grades g on g.grade_sheet_id = gs.id
    where gs.offering_id = ${exam.offeringId} and gs.epoch = ${exam.epoch} and g.student_id = ${studentId}))`;

export type ExamClash = {
  examId: string;
  studentId: string;
  student: string;
  studentNumber: string;
  other: { id: string; discipline: string; classCode: string; kind: "frequencia" | "exame"; startsAt: Date; durationMinutes: number };
};

/** For each of these tests, the students who sit it and also another test at an overlapping time. */
export async function examStudentClashes(db: Pick<DB, "select">, tenantId: string, examIds: string[]): Promise<ExamClash[]> {
  if (!examIds.length) return [];
  const a = alias(s.examSessions, "clash_a");
  const b = alias(s.examSessions, "clash_b");
  const ea = alias(s.offeringEnrollments, "clash_ea");
  const eb = alias(s.offeringEnrollments, "clash_eb");
  const ob = alias(s.offerings, "clash_ob");
  const rows = await db
    .select({
      examId: a.id,
      studentId: ea.studentId,
      student: s.users.fullName,
      studentNumber: s.students.studentNumber,
      otherId: b.id,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      kind: b.kind,
      startsAt: b.startsAt,
      durationMinutes: b.durationMinutes,
    })
    .from(a)
    .innerJoin(ea, eq(ea.offeringId, a.offeringId))
    .innerJoin(eb, eq(eb.studentId, ea.studentId))
    .innerJoin(
      b,
      and(
        eq(b.offeringId, eb.offeringId),
        eq(b.tenantId, a.tenantId),
        ne(b.id, a.id),
        sql`${b.startsAt} < ${a.startsAt} + ${a.durationMinutes} * interval '1 minute'`,
        sql`${a.startsAt} < ${b.startsAt} + ${b.durationMinutes} * interval '1 minute'`,
      ),
    )
    .innerJoin(ob, eq(ob.id, b.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, ob.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, ob.classGroupId))
    .innerJoin(s.students, eq(s.students.id, ea.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(a.tenantId, tenantId), inArray(a.id, examIds), sitsExam(a, ea.studentId), sitsExam(b, eb.studentId)))
    .orderBy(asc(s.users.fullName), asc(b.startsAt));
  return rows.map(({ otherId, discipline, classCode, kind, startsAt, durationMinutes, ...r }) => ({
    ...r,
    other: { id: otherId, discipline, classCode, kind, startsAt, durationMinutes },
  }));
}

type ClashLesson = { id: string; offeringId: string; weekday: number; startsAt: string; endsAt: string; discipline: string; classCode: string };
type ClashExam = { id: string; offeringId: string; kind: "frequencia" | "exame"; startsAt: Date; durationMinutes: number; discipline: string; classCode: string };

/** Two of the student's lessons or tests at the same time: each pair once. */
export type Pair<T> = [T, T];

function pairsOf<T extends { id: string }>(clashes: Map<string, T[]>, items: T[]): Pair<T>[] {
  const order = new Map(items.map((x, i) => [x.id, i]));
  const pairs: Pair<T>[] = [];
  for (const x of items) for (const y of clashes.get(x.id) ?? []) if (order.get(x.id)! < order.get(y.id)!) pairs.push([x, y]);
  return pairs;
}

/**
 * The student's clashes: weekly lessons of the semester that overlap (from
 * disciplinas of different turmas, or a turma's own mistake), and tests to
 * come that overlap among those the student sits.
 */
export async function studentClashes(db: Pick<DB, "select">, tenantId: string, studentId: string, semesterId: string | null, now = new Date()) {
  const lessons: ClashLesson[] = semesterId
    ? (
        await db
          .select({
            id: s.scheduleEntries.id,
            offeringId: s.scheduleEntries.offeringId,
            weekday: s.scheduleEntries.weekday,
            startsAt: s.scheduleEntries.startsAt,
            endsAt: s.scheduleEntries.endsAt,
            discipline: s.disciplines.name,
            classCode: s.classGroups.code,
          })
          .from(s.scheduleEntries)
          .innerJoin(s.offeringEnrollments, eq(s.offeringEnrollments.offeringId, s.scheduleEntries.offeringId))
          .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
          .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
          .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
          .where(and(eq(s.scheduleEntries.tenantId, tenantId), eq(s.offeringEnrollments.studentId, studentId), eq(s.offerings.semesterId, semesterId)))
          .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt))
      ).map((x) => ({ ...x, startsAt: hhmm(x.startsAt), endsAt: hhmm(x.endsAt) }))
    : [];
  const exams: ClashExam[] = await db
    .select({
      id: s.examSessions.id,
      offeringId: s.examSessions.offeringId,
      kind: s.examSessions.kind,
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
    })
    .from(s.examSessions)
    .innerJoin(s.offeringEnrollments, eq(s.offeringEnrollments.offeringId, s.examSessions.offeringId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        eq(s.offeringEnrollments.studentId, studentId),
        gte(s.examSessions.startsAt, now),
        sitsExam(s.examSessions, studentId),
      ),
    )
    .orderBy(asc(s.examSessions.startsAt));
  return {
    lessons: pairsOf(lessonClashes(lessons), lessons),
    exams: pairsOf(examClashes(exams), exams),
  };
}

/** Lessons on the same weekday whose times overlap, of different disciplinas. */
export const lessonClashes = <T extends { id: string; offeringId: string; weekday: number; startsAt: string; endsAt: string }>(items: T[]) =>
  clashesAmong(items, (a, b) => a.offeringId !== b.offeringId && a.weekday === b.weekday && overlaps(a.startsAt, a.endsAt, b.startsAt, b.endsAt));

/** Tests whose times overlap. */
export const examClashes = <T extends { id: string; startsAt: Date; durationMinutes: number }>(items: T[]) =>
  clashesAmong(
    items,
    (a, b) => a.startsAt.getTime() < b.startsAt.getTime() + b.durationMinutes * 60_000 && b.startsAt.getTime() < a.startsAt.getTime() + a.durationMinutes * 60_000,
  );
