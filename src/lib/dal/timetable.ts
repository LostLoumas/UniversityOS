import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { hhmm } from "@/lib/attendance";
import { EPOCH_LABEL, formatDate, todayInLuanda, WEEKDAYS } from "@/lib/locale";
import { can, ROLE_LABEL } from "@/lib/permissions";
import {
  addMinutes,
  EXAM_KIND_LABEL,
  LESSON_KIND_LABEL,
  luandaInstant,
  luandaParts,
  overlaps,
  parseExam,
  parseRoom,
  parseSlot,
  parseUnavailability,
  invigilatorsNeeded,
  ROOM_EQUIPMENT_LABEL,
  ROOM_KIND_LABEL,
  studentsPerInvigilator,
  weekdayOfDate,
  type ExamInput,
  type RoomInput,
  type SlotInput,
  type UnavailabilityInput,
} from "@/lib/timetable";
import { examStudentClashes, sitsExam } from "./clashes";
import { redatedNotice, redateResitFees } from "./recurso-fees";
import { courseInScope, isCourseInScope } from "./scope";

/**
 * Timetables (horários), rooms (salas) and the exam calendar (calendário de provas)
 *
 * - The Secretaria (`horarios.gerir`, within its âmbito) keeps each turma's
 *   weekly lessons and the dates of its frequências and exames, in rooms
 *   chosen from the university's list, with the docentes who invigilate.
 * - A room is looked after by one faculty or by the whole university. Someone
 *   without an âmbito changes any room; someone limited to a faculty or one of
 *   its courses changes that faculty's rooms. Anyone may book any room.
 * - A room with fewer seats than the students enrolled in a discipline can't
 *   be booked for it, and a room's seats can't be cut below a booking it
 *   already has. Bookings that enrolment has since outgrown are flagged.
 * - A lesson can't overlap another of the same turma, the same room or the
 *   same docente in the same semester, nor a time the docente can't teach. A
 *   test or exam can't overlap another of the same turma or in the same room,
 *   and its docente and invigilators must be free: not unavailable then, and
 *   not in another test or exam. Checks and writes run under one lock per
 *   university, so two people saving at once can't both pass.
 * - A student who also takes a disciplina with another turma may be given two
 *   tests at once: that is flagged on the test and the turma, not refused
 *   (see `clashes.ts`).
 * - Docentes keep their own unavailable times (every semester, or one); the
 *   Secretaria can too. A time can't be blocked while a lesson, test or
 *   invigilation of theirs is already there.
 * - Students, the docente and the invigilators are told when a test or exam
 *   is set, moved or cancelled. Every change goes to the activity log.
 * - A lesson slot with recorded lessons can be changed but not deleted: the
 *   roll calls point to it. Recorded lessons keep their own date and time.
 */

export class TimetableError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_INVIGILATORS = 8;

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

function assertMayManage(viewer: Viewer) {
  if (!can(viewer, "horarios.gerir")) throw new TimetableError("Sem permissão para gerir horários e provas.");
}

/** One university-wide lock for the length of the transaction. */
async function lockTimetable(tx: Pick<DB, "execute">, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`horarios:${tenantId}`}))`);
}

const when = (weekday: number, startsAt: string, endsAt: string) => `${WEEKDAYS[weekday].toLowerCase()} das ${hhmm(startsAt)} às ${hhmm(endsAt)}`;

/** Semesters still running or to come: where a booking still matters. */
const liveSemester = (semesterId: SQLWrapper) => sql`${semesterId} in (select sm.id from semesters sm where sm.ends_on >= ${todayInLuanda()})`;

async function institutionName(db: Pick<DB, "select">, tenantId: string) {
  const [i] = await db.select({ name: s.institutions.name }).from(s.institutions).where(eq(s.institutions.id, tenantId));
  return i?.name ?? "";
}

const enrolledIn = sql<number>`(select count(*) from offering_enrollments oe where oe.offering_id = "offerings"."id")::int`;

const seats = (n: number) => `${n} ${n === 1 ? "lugar" : "lugares"}`;

/** Students per invigilator under the university's settings (0: not checked). */
async function perInvigilator(db: Pick<DB, "select">, tenantId: string) {
  const [i] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, tenantId));
  return studentsPerInvigilator(i?.settings);
}

/**
 * Whether a test has fewer people watching than its students need: the
 * discipline's docente (when there is one) and the invigilators, against one
 * for every `per` students. SQL, for counts over many tests.
 */
const understaffed = (per: number) =>
  per > 0
    ? sql`((case when o.lecturer_id is null then 0 else 1 end) + (select count(*) from exam_invigilators ei where ei.exam_id = es.id))
        < ceil((select count(*) from offering_enrollments oe where oe.offering_id = o.id)::numeric / ${per})`
    : sql`false`;

/* ───────────────────────── Reading ───────────────────────── */

export async function listSemesters(viewer: Viewer) {
  assertMayManage(viewer);
  const db = await getDb();
  return db
    .select({ id: s.semesters.id, label: s.semesters.label, academicYear: s.academicYears.label, isCurrent: s.semesters.isCurrent })
    .from(s.semesters)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(eq(s.semesters.tenantId, viewer.tenantId))
    .orderBy(desc(s.semesters.startsOn));
}

/** Semesters running or to come, for choosing when an unavailable time applies (docentes and the Secretaria). */
export async function liveSemesters(viewer: Viewer) {
  const db = await getDb();
  return db
    .select({ id: s.semesters.id, label: s.semesters.label, academicYear: s.academicYears.label, isCurrent: s.semesters.isCurrent })
    .from(s.semesters)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.semesters.tenantId, viewer.tenantId), gte(s.semesters.endsOn, todayInLuanda())))
    .orderBy(asc(s.semesters.startsOn));
}

/** Lessons and exams of a turma in a semester whose room has fewer seats than the students enrolled. */
const overfullIn = (semesterId: string) => sql<number>`(
  (select count(*) from schedule_entries se join offerings o on o.id = se.offering_id join rooms r on r.id = se.room_id
    where o.class_group_id = "class_groups"."id" and o.semester_id = ${semesterId} and r.capacity < (select count(*) from offering_enrollments oe where oe.offering_id = o.id))
  + (select count(*) from exam_sessions es join offerings o on o.id = es.offering_id join rooms r on r.id = es.room_id
    where o.class_group_id = "class_groups"."id" and o.semester_id = ${semesterId} and es.starts_at >= now() and r.capacity < (select count(*) from offering_enrollments oe where oe.offering_id = o.id))
)::int`;

/** Turmas with disciplines open in the semester, in the viewer's âmbito, with how much of their timetable is set. */
export async function listTimetableGroups(viewer: Viewer, semesterId: string) {
  assertMayManage(viewer);
  if (!UUID.test(semesterId)) return [];
  const db = await getDb();
  const per = await perInvigilator(db, viewer.tenantId);
  const groups = await db
    .select({
      id: s.classGroups.id,
      code: s.classGroups.code,
      course: s.courses.name,
      yearOfStudy: s.classGroups.yearOfStudy,
      shift: s.classGroups.shift,
      disciplines: sql<number>`count(distinct ${s.offerings.id})::int`,
      slots: sql<number>`count(distinct ${s.scheduleEntries.id})::int`,
      withoutSlots: sql<number>`count(distinct ${s.offerings.id}) filter (where not exists (select 1 from schedule_entries se where se.offering_id = "offerings"."id"))::int`,
      exams: sql<number>`(select count(*) from exam_sessions es join offerings o on o.id = es.offering_id where o.class_group_id = "class_groups"."id" and o.semester_id = ${semesterId})::int`,
      overfull: overfullIn(semesterId),
      // Tests to come with fewer people watching than their students need.
      understaffed: sql<number>`(select count(*) from exam_sessions es join offerings o on o.id = es.offering_id
        where o.class_group_id = "class_groups"."id" and o.semester_id = ${semesterId} and es.starts_at >= now() and ${understaffed(per)})::int`,
    })
    .from(s.offerings)
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .leftJoin(s.scheduleEntries, eq(s.scheduleEntries.offeringId, s.offerings.id))
    .where(and(eq(s.offerings.tenantId, viewer.tenantId), eq(s.offerings.semesterId, semesterId), courseInScope(viewer, s.classGroups.courseId)))
    .groupBy(s.classGroups.id, s.courses.name)
    .orderBy(asc(s.courses.name), asc(s.classGroups.yearOfStudy), asc(s.classGroups.code));

  // Tests to come where a student also sits another test at the same time.
  const upcoming = groups.length
    ? await db
        .select({ id: s.examSessions.id, classGroupId: s.offerings.classGroupId })
        .from(s.examSessions)
        .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
        .where(
          and(
            eq(s.examSessions.tenantId, viewer.tenantId),
            eq(s.offerings.semesterId, semesterId),
            gte(s.examSessions.startsAt, new Date()),
            inArray(s.offerings.classGroupId, groups.map((g) => g.id)),
          ),
        )
    : [];
  const clashing = new Set((await examStudentClashes(db, viewer.tenantId, upcoming.map((e) => e.id))).map((c) => c.examId));
  return groups.map((g) => ({ ...g, clashing: upcoming.filter((e) => e.classGroupId === g.id && clashing.has(e.id)).length }));
}

/** One turma's semester: its disciplines, weekly lessons and tests/exams (with their invigilators). */
export async function getGroupTimetable(viewer: Viewer, classGroupId: string, semesterId: string) {
  assertMayManage(viewer);
  if (!UUID.test(classGroupId) || !UUID.test(semesterId)) return null;
  const db = await getDb();
  const [group] = await db
    .select({ id: s.classGroups.id, code: s.classGroups.code, courseId: s.classGroups.courseId, course: s.courses.name, yearOfStudy: s.classGroups.yearOfStudy, shift: s.classGroups.shift })
    .from(s.classGroups)
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .where(and(eq(s.classGroups.id, classGroupId), eq(s.classGroups.tenantId, viewer.tenantId)));
  if (!group || !(await isCourseInScope(viewer, group.courseId, db))) return null;

  const [semester] = await db
    .select({ label: s.semesters.label, academicYear: s.academicYears.label })
    .from(s.semesters)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.semesters.id, semesterId), eq(s.semesters.tenantId, viewer.tenantId)));
  if (!semester) return null;
  const institution = await institutionName(db, viewer.tenantId);

  const offerings = await db
    .select({ id: s.offerings.id, discipline: s.disciplines.name, code: s.disciplines.code, lecturerId: s.offerings.lecturerId, lecturer: s.users.fullName, enrolled: enrolledIn })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.offerings.classGroupId, classGroupId), eq(s.offerings.semesterId, semesterId)))
    .orderBy(asc(s.disciplines.name));
  const ids = offerings.map((o) => o.id);
  if (!ids.length) return { group, semester, institution, offerings, slots: [], exams: [], perInvigilator: 0 };

  const slots = await db
    .select({
      id: s.scheduleEntries.id,
      offeringId: s.scheduleEntries.offeringId,
      weekday: s.scheduleEntries.weekday,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      roomId: s.scheduleEntries.roomId,
      room: s.rooms.name,
      roomCapacity: s.rooms.capacity,
      kind: s.scheduleEntries.kind,
      lessons: sql<number>`(select count(*) from attendance_sessions a where a.schedule_entry_id = "schedule_entries"."id")::int`,
    })
    .from(s.scheduleEntries)
    .leftJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
    .where(inArray(s.scheduleEntries.offeringId, ids))
    .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt));
  const exams = await db
    .select({
      id: s.examSessions.id,
      offeringId: s.examSessions.offeringId,
      kind: s.examSessions.kind,
      epoch: s.examSessions.epoch,
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      roomId: s.examSessions.roomId,
      room: s.rooms.name,
      roomCapacity: s.rooms.capacity,
    })
    .from(s.examSessions)
    .leftJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .where(inArray(s.examSessions.offeringId, ids))
    .orderBy(asc(s.examSessions.startsAt));
  const watchers = exams.length
    ? await db
        .select({ examId: s.examInvigilators.examId, userId: s.examInvigilators.userId, name: s.users.fullName })
        .from(s.examInvigilators)
        .innerJoin(s.users, eq(s.users.id, s.examInvigilators.userId))
        .where(inArray(s.examInvigilators.examId, exams.map((e) => e.id)))
        .orderBy(asc(s.users.fullName))
    : [];
  const per = await perInvigilator(db, viewer.tenantId);
  const now = new Date();
  const clashes = await examStudentClashes(db, viewer.tenantId, exams.filter((x) => x.startsAt >= now).map((x) => x.id));

  const byId = new Map(offerings.map((o) => [o.id, o]));
  return {
    group,
    semester,
    institution,
    offerings,
    slots: slots.map((x) => {
      const off = byId.get(x.offeringId)!;
      return { ...x, startsAt: hhmm(x.startsAt), endsAt: hhmm(x.endsAt), discipline: off.discipline, lecturer: off.lecturer, enrolled: off.enrolled };
    }),
    exams: exams.map((x) => {
      const off = byId.get(x.offeringId)!;
      const invigilators = watchers.filter((w) => w.examId === x.id).map((w) => ({ id: w.userId, name: w.name }));
      return {
        ...x,
        ...luandaParts(x.startsAt),
        discipline: off.discipline,
        enrolled: off.enrolled,
        invigilators,
        // People watching (the docente counts) against those the students need; 0 needed = not checked.
        watching: (off.lecturerId ? 1 : 0) + invigilators.length,
        needed: invigilatorsNeeded(off.enrolled, per),
        past: x.startsAt < now,
        // Students who sit another test at the same time (tests to come only).
        clashes: clashes.filter((c) => c.examId === x.id),
      };
    }),
    perInvigilator: per,
  };
}

/* ───────────────────────── Rooms ───────────────────────── */

/**
 * The faculty a viewer limited to an âmbito works in: their faculty, or their
 * course's. `undefined` when not limited (the whole university).
 */
export async function viewerFaculty(db: Pick<DB, "select">, viewer: Viewer): Promise<string | null | undefined> {
  if (viewer.scopeFacultyId) return viewer.scopeFacultyId;
  if (!viewer.scopeCourseId) return undefined;
  const [c] = await db
    .select({ facultyId: s.departments.facultyId })
    .from(s.courses)
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(eq(s.courses.id, viewer.scopeCourseId));
  return c?.facultyId ?? null;
}

/** Whether someone working in `faculty` (undefined: the whole university) may change a room looked after by `roomFaculty`. */
const mayEditRoom = (faculty: string | null | undefined, roomFaculty: string | null) => faculty === undefined || (roomFaculty !== null && roomFaculty === faculty);

const liveLessonsIn = (roomId: SQLWrapper | string) =>
  sql<number>`(select count(*) from schedule_entries se join offerings o on o.id = se.offering_id where se.room_id = ${roomId} and ${liveSemester(sql.raw("o.semester_id"))})::int`;
/** `"rooms"."id"` written out: in a query on rooms alone, Drizzle doesn't qualify its columns, and the subqueries need it. */
const ROOM_ID = sql.raw(`"rooms"."id"`);
const futureExamsIn = (roomId: SQLWrapper | string) => sql<number>`(select count(*) from exam_sessions es where es.room_id = ${roomId} and es.starts_at >= now())::int`;
/** Bookings from today on with more students enrolled than the room seats. */
const overfullBookingsIn = sql<number>`(
  (select count(*) from schedule_entries se join offerings o on o.id = se.offering_id
    where se.room_id = "rooms"."id" and ${liveSemester(sql.raw("o.semester_id"))} and "rooms"."capacity" < (select count(*) from offering_enrollments oe where oe.offering_id = o.id))
  + (select count(*) from exam_sessions es where es.room_id = "rooms"."id" and es.starts_at >= now()
    and "rooms"."capacity" < (select count(*) from offering_enrollments oe where oe.offering_id = es.offering_id))
)::int`;

/** Every room, in use first, with what is booked in it from today on and whether the viewer may change it. */
export async function listRooms(viewer: Viewer) {
  assertMayManage(viewer);
  const db = await getDb();
  const faculty = await viewerFaculty(db, viewer);
  const rows = await db
    .select({
      id: s.rooms.id,
      name: s.rooms.name,
      capacity: s.rooms.capacity,
      kind: s.rooms.kind,
      building: s.rooms.building,
      facultyId: s.rooms.facultyId,
      faculty: s.faculties.name,
      equipment: s.rooms.equipment,
      active: s.rooms.active,
      lessons: liveLessonsIn(ROOM_ID),
      exams: futureExamsIn(ROOM_ID),
      overfull: overfullBookingsIn,
      used: sql<boolean>`(exists (select 1 from schedule_entries se where se.room_id = ${ROOM_ID}) or exists (select 1 from exam_sessions es where es.room_id = ${ROOM_ID}))`,
    })
    .from(s.rooms)
    .leftJoin(s.faculties, eq(s.faculties.id, s.rooms.facultyId))
    .where(eq(s.rooms.tenantId, viewer.tenantId))
    .orderBy(desc(s.rooms.active), asc(s.rooms.name));
  return rows.map((r) => ({ ...r, editable: mayEditRoom(faculty, r.facultyId) }));
}

/** What the viewer may do on the rooms page: add rooms, and for which faculties. */
export async function roomSettings(viewer: Viewer) {
  assertMayManage(viewer);
  const db = await getDb();
  const faculty = await viewerFaculty(db, viewer);
  const faculties = await db
    .select({ id: s.faculties.id, name: s.faculties.name })
    .from(s.faculties)
    .where(and(eq(s.faculties.tenantId, viewer.tenantId), faculty === undefined ? undefined : eq(s.faculties.id, faculty ?? "00000000-0000-0000-0000-000000000000")))
    .orderBy(asc(s.faculties.name));
  // Not limited: any faculty, or the whole university. Limited: their own faculty only.
  return { wholeUniversity: faculty === undefined, faculties, mayAdd: faculty === undefined || faculties.length > 0 };
}

/** The discipline with most students among the room's bookings from today on. */
async function largestBookingIn(db: Pick<DB, "select">, tenantId: string, roomId: string) {
  const [row] = await db
    .select({ discipline: s.disciplines.name, classCode: s.classGroups.code, size: enrolledIn })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.offerings.tenantId, tenantId),
        or(
          and(sql`exists (select 1 from schedule_entries se where se.offering_id = ${s.offerings.id} and se.room_id = ${roomId})`, liveSemester(s.offerings.semesterId)),
          sql`exists (select 1 from exam_sessions es where es.offering_id = ${s.offerings.id} and es.room_id = ${roomId} and es.starts_at >= now())`,
        ),
      ),
    )
    .orderBy(desc(enrolledIn))
    .limit(1);
  return row ?? null;
}

/** A room the viewer may change, or an error saying whose it is. */
async function editableRoom(db: Pick<DB, "select">, viewer: Viewer, roomId: string) {
  if (!UUID.test(roomId)) throw new TimetableError("Sala não encontrada.");
  const [room] = await db
    .select({ room: s.rooms, faculty: s.faculties.name })
    .from(s.rooms)
    .leftJoin(s.faculties, eq(s.faculties.id, s.rooms.facultyId))
    .where(and(eq(s.rooms.id, roomId), eq(s.rooms.tenantId, viewer.tenantId)));
  if (!room) throw new TimetableError("Sala não encontrada.");
  if (!mayEditRoom(await viewerFaculty(db, viewer), room.room.facultyId)) {
    throw new TimetableError(
      room.faculty
        ? `A sala ${room.room.name} é da ${room.faculty}: só a podem alterar quem gere os horários dessa faculdade ou de toda a universidade.`
        : `A sala ${room.room.name} é de toda a universidade: só a pode alterar quem gere os horários de toda a universidade.`,
    );
  }
  return room.room;
}

/** Add a room (roomId null) or change it. Someone limited to a faculty adds and changes that faculty's rooms only. */
export async function saveRoom(viewer: Viewer, roomId: string | null, input: RoomInput) {
  assertMayManage(viewer);
  const parsed = parseRoom(input);
  if ("errors" in parsed) throw new TimetableError("Corrija os campos assinalados.", parsed.errors);
  const room = parsed.room;
  const db = await getDb();
  const faculty = await viewerFaculty(db, viewer);
  if (faculty !== undefined) {
    if (!faculty) throw new TimetableError("O seu âmbito não pertence a nenhuma faculdade: não pode acrescentar salas.");
    room.facultyId = faculty; // their own faculty's, whatever the form said
  } else if (room.facultyId) {
    const [f] = await db.select({ id: s.faculties.id }).from(s.faculties).where(and(eq(s.faculties.id, room.facultyId), eq(s.faculties.tenantId, viewer.tenantId)));
    if (!f) throw new TimetableError("Corrija os campos assinalados.", { facultyId: "Escolha a faculdade da lista." });
  }
  try {
    return await db.transaction(async (tx) => {
      await lockTimetable(tx, viewer.tenantId);
      const before = roomId ? await editableRoom(tx, viewer, roomId) : undefined;
      if (before) {
        const largest = await largestBookingIn(tx, viewer.tenantId, before.id);
        if (largest && largest.size > room.capacity) {
          throw new TimetableError(
            `${largest.discipline} (turma ${largest.classCode}), com ${largest.size} estudantes, tem aulas ou provas nesta sala. Mude-as para outra sala antes de reduzir os lugares.`,
            { capacity: `Pelo menos ${largest.size} lugares.` },
          );
        }
      }
      const [saved] = before
        ? await tx.update(s.rooms).set(room).where(eq(s.rooms.id, before.id)).returning({ id: s.rooms.id })
        : await tx.insert(s.rooms).values({ ...room, tenantId: viewer.tenantId }).returning({ id: s.rooms.id });
      const changes = before
        ? [
            before.name !== room.name ? `nome ${before.name} → ${room.name}` : null,
            before.capacity !== room.capacity ? `lugares ${before.capacity ?? "por indicar"} → ${room.capacity}` : null,
            before.kind !== room.kind ? `tipo ${ROOM_KIND_LABEL[before.kind].toLowerCase()} → ${ROOM_KIND_LABEL[room.kind].toLowerCase()}` : null,
            (before.building ?? null) !== room.building ? `edifício ${before.building ?? "—"} → ${room.building ?? "—"}` : null,
            (before.facultyId ?? null) !== room.facultyId ? "faculdade responsável" : null,
            [...before.equipment].sort().join() !== [...room.equipment].sort().join()
              ? `equipamento: ${room.equipment.map((e) => ROOM_EQUIPMENT_LABEL[e].toLowerCase()).join(", ") || "nenhum"}`
              : null,
          ].filter(Boolean)
        : [];
      if (!before || changes.length) {
        await recordAudit(
          {
            tenantId: viewer.tenantId,
            actorUserId: viewer.userId,
            action: before ? "sala.alterada" : "sala.criada",
            summary: before
              ? `Alterou a sala ${room.name}: ${changes.join(", ")}`
              : `Acrescentou ${ROOM_KIND_LABEL[room.kind].toLowerCase()} ${room.name} (${seats(room.capacity)})`,
            entityType: "sala",
            entityId: saved.id,
          },
          tx,
        );
      }
      return saved.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new TimetableError("Corrija os campos assinalados.", { name: "Já existe uma sala com este nome." });
    throw e;
  }
}

/** Retire a room (it stays in past timetables but can't be booked) or bring it back. */
export async function setRoomActive(viewer: Viewer, roomId: string, active: boolean) {
  assertMayManage(viewer);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    await editableRoom(tx, viewer, roomId);
    const [room] = await tx
      .select({ name: s.rooms.name, active: s.rooms.active, lessons: liveLessonsIn(ROOM_ID), exams: futureExamsIn(ROOM_ID) })
      .from(s.rooms)
      .where(eq(s.rooms.id, roomId));
    if (room.active === active) return;
    if (!active && (room.lessons || room.exams)) {
      const parts = [
        room.lessons ? `${room.lessons} ${room.lessons === 1 ? "aula" : "aulas"} no horário` : null,
        room.exams ? `${room.exams} ${room.exams === 1 ? "prova marcada" : "provas marcadas"}` : null,
      ];
      throw new TimetableError(`A sala ${room.name} tem ${parts.filter(Boolean).join(" e ")}. Mude-as para outra sala antes de a retirar.`);
    }
    await tx.update(s.rooms).set({ active }).where(eq(s.rooms.id, roomId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: active ? "sala.reactivada" : "sala.retirada",
        summary: active ? `Voltou a pôr a sala ${room.name} em uso` : `Retirou a sala ${room.name}`,
        entityType: "sala",
        entityId: roomId,
      },
      tx,
    );
  });
}

/** Delete a room typed by mistake; one that was ever booked can only be retired. */
export async function deleteRoom(viewer: Viewer, roomId: string) {
  assertMayManage(viewer);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    const room = await editableRoom(tx, viewer, roomId);
    const [slot] = await tx.select({ id: s.scheduleEntries.id }).from(s.scheduleEntries).where(eq(s.scheduleEntries.roomId, roomId)).limit(1);
    const [exam] = await tx.select({ id: s.examSessions.id }).from(s.examSessions).where(eq(s.examSessions.roomId, roomId)).limit(1);
    if (slot || exam) throw new TimetableError(`A sala ${room.name} já foi usada em horários ou provas: retire-a em vez de a apagar.`);
    await tx.delete(s.rooms).where(eq(s.rooms.id, roomId));
    await recordAudit(
      { tenantId: viewer.tenantId, actorUserId: viewer.userId, action: "sala.apagada", summary: `Apagou a sala ${room.name}`, entityType: "sala", entityId: roomId },
      tx,
    );
  });
}

/* ───────────────────────── Shared ───────────────────────── */

async function loadOffering(db: DB, viewer: Viewer, offeringId: string) {
  if (!UUID.test(offeringId)) throw new TimetableError("Escolha a disciplina.", { offeringId: "Escolha a disciplina." });
  const [off] = await db
    .select({
      id: s.offerings.id,
      semesterId: s.offerings.semesterId,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      courseId: s.classGroups.courseId,
      lecturerId: s.offerings.lecturerId,
      lecturerUserId: s.lecturers.userId,
      lecturerName: s.users.fullName,
      discipline: s.disciplines.name,
      enrolled: enrolledIn,
    })
    .from(s.offerings)
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.offerings.id, offeringId), eq(s.offerings.tenantId, viewer.tenantId)));
  if (!off) throw new TimetableError("Disciplina não encontrada.");
  if (!(await isCourseInScope(viewer, off.courseId, db))) throw new TimetableError("Esta turma está fora do seu âmbito.");
  return off;
}

type Offering = Awaited<ReturnType<typeof loadOffering>>;

/**
 * The room chosen for a lesson or exam: it must exist and be in use (a booking
 * that already had a retired room may keep it), and seat everyone enrolled.
 */
async function bookableRoom(db: Pick<DB, "select">, tenantId: string, roomId: string | null, keep: string | null | undefined, off: Offering) {
  if (!roomId) return null;
  const [room] = await db.select().from(s.rooms).where(and(eq(s.rooms.id, roomId), eq(s.rooms.tenantId, tenantId)));
  if (!room) throw new TimetableError("Corrija os campos assinalados.", { roomId: "Escolha uma sala da lista." });
  if (!room.active && room.id !== keep) throw new TimetableError("Corrija os campos assinalados.", { roomId: `A sala ${room.name} foi retirada: escolha outra.` });
  if (room.capacity !== null && off.enrolled > room.capacity) {
    throw new TimetableError(`A sala ${room.name} tem ${seats(room.capacity)} e ${off.discipline} tem ${off.enrolled} estudantes inscritos.`, {
      roomId: "Sala pequena demais para a turma.",
    });
  }
  return room;
}

async function roomName(db: Pick<DB, "select">, roomId: string | null) {
  if (!roomId) return null;
  const [r] = await db.select({ name: s.rooms.name }).from(s.rooms).where(eq(s.rooms.id, roomId));
  return r?.name ?? null;
}

/**
 * A docente's unavailable times on a weekday: the weekly ones that apply in
 * these semesters (every semester, or one of them) and, with `date`, the ones
 * for that date only. Lessons pass no date: a single day off doesn't stop a
 * weekly lesson from being timetabled.
 */
async function awayOn(db: Pick<DB, "select">, tenantId: string, lecturerId: string, weekday: number, semesterIds: string[], date?: string) {
  const u = s.lecturerUnavailability;
  const weekly = and(isNull(u.onDate), semesterIds.length ? or(isNull(u.semesterId), inArray(u.semesterId, semesterIds)) : isNull(u.semesterId));
  return db
    .select()
    .from(u)
    .where(and(eq(u.tenantId, tenantId), eq(u.lecturerId, lecturerId), eq(u.weekday, weekday), date ? or(weekly, eq(u.onDate, date)) : weekly));
}

const awayText = (who: string, a: { weekday: number; startsAt: string; endsAt: string; note: string | null; onDate?: string | null }) =>
  `${who} não está disponível ${a.onDate ? `a ${formatDate(a.onDate)}, das ${hhmm(a.startsAt)} às ${hhmm(a.endsAt)}` : when(a.weekday, a.startsAt, a.endsAt)}${a.note ? ` (${a.note})` : ""}.`;

/* ───────────────────────── Weekly lessons ───────────────────────── */

/**
 * The first clash of a weekly lesson with the turma's, the room's or the
 * docente's other lessons that semester, or with a time the docente can't teach.
 */
async function slotClash(db: Pick<DB, "select">, tenantId: string, off: Offering, slot: { weekday: number; startsAt: string; endsAt: string; roomId: string | null }, exceptId: string | null) {
  const others = await db
    .select({
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      roomId: s.scheduleEntries.roomId,
      room: s.rooms.name,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      lecturerId: s.offerings.lecturerId,
      discipline: s.disciplines.name,
    })
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
    .where(
      and(
        eq(s.scheduleEntries.tenantId, tenantId),
        eq(s.offerings.semesterId, off.semesterId),
        eq(s.scheduleEntries.weekday, slot.weekday),
        exceptId ? ne(s.scheduleEntries.id, exceptId) : undefined,
      ),
    );
  for (const o of others) {
    if (!overlaps(slot.startsAt, slot.endsAt, hhmm(o.startsAt), hhmm(o.endsAt))) continue;
    const at = when(slot.weekday, o.startsAt, o.endsAt);
    if (o.classGroupId === off.classGroupId) return `A turma ${o.classCode} já tem ${o.discipline} ${at}.`;
    if (o.roomId && o.roomId === slot.roomId) return `A sala ${o.room} está ocupada ${at}, com ${o.discipline} (turma ${o.classCode}).`;
    if (off.lecturerId && o.lecturerId === off.lecturerId) return `O docente já dá ${o.discipline} (turma ${o.classCode}) ${at}.`;
  }
  if (off.lecturerId) {
    const away = await awayOn(db, tenantId, off.lecturerId, slot.weekday, [off.semesterId]);
    const a = away.find((x) => overlaps(slot.startsAt, slot.endsAt, hhmm(x.startsAt), hhmm(x.endsAt)));
    if (a) return awayText(off.lecturerName ?? "O docente", a);
  }
  return null;
}

const slotText = (x: { weekday: number; startsAt: string; endsAt: string }, room: string | null | undefined) =>
  `${when(x.weekday, x.startsAt, x.endsAt)}${room ? `, ${room}` : ""}`;

/** Add a weekly lesson (slotId null) or change one. */
export async function saveSlot(viewer: Viewer, slotId: string | null, offeringId: string, input: SlotInput) {
  assertMayManage(viewer);
  const parsed = parseSlot(input);
  if ("errors" in parsed) throw new TimetableError("Corrija os campos assinalados.", parsed.errors);
  const slot = parsed.slot;
  const db = await getDb();
  const off = await loadOffering(db, viewer, offeringId);

  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    let before: typeof s.scheduleEntries.$inferSelect | undefined;
    if (slotId) {
      if (!UUID.test(slotId)) throw new TimetableError("Aula não encontrada.");
      [before] = await tx.select().from(s.scheduleEntries).where(and(eq(s.scheduleEntries.id, slotId), eq(s.scheduleEntries.tenantId, viewer.tenantId)));
      if (!before || before.offeringId !== off.id) throw new TimetableError("Aula não encontrada.");
    }
    const room = await bookableRoom(tx, viewer.tenantId, slot.roomId, before?.roomId, off);
    const clash = await slotClash(tx, viewer.tenantId, off, slot, slotId);
    if (clash) throw new TimetableError(clash);

    if (before) await tx.update(s.scheduleEntries).set(slot).where(eq(s.scheduleEntries.id, before.id));
    else await tx.insert(s.scheduleEntries).values({ ...slot, tenantId: viewer.tenantId, offeringId: off.id });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: before ? "horario.alterado" : "horario.criado",
        summary: before
          ? `Mudou a aula de ${off.discipline} (turma ${off.classCode}) de ${slotText(before, await roomName(tx, before.roomId))} para ${slotText(slot, room?.name)}`
          : `Marcou aula ${LESSON_KIND_LABEL[slot.kind].toLowerCase()} de ${off.discipline} (turma ${off.classCode}): ${slotText(slot, room?.name)}`,
        entityType: "horario",
        entityId: off.classGroupId,
      },
      tx,
    );
  });
}

export async function deleteSlot(viewer: Viewer, slotId: string) {
  assertMayManage(viewer);
  if (!UUID.test(slotId)) throw new TimetableError("Aula não encontrada.");
  const db = await getDb();
  const [slot] = await db.select().from(s.scheduleEntries).where(and(eq(s.scheduleEntries.id, slotId), eq(s.scheduleEntries.tenantId, viewer.tenantId)));
  if (!slot) throw new TimetableError("Aula não encontrada.");
  const off = await loadOffering(db, viewer, slot.offeringId);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.attendanceSessions).where(eq(s.attendanceSessions.scheduleEntryId, slotId));
  if (n > 0) {
    throw new TimetableError(
      `Já ${n === 1 ? "foi registada 1 aula" : `foram registadas ${n} aulas`} neste horário: não pode ser apagado. Mude o dia, a hora ou a sala em vez disso.`,
    );
  }
  const room = await roomName(db, slot.roomId);
  await db.transaction(async (tx) => {
    await tx.delete(s.scheduleEntries).where(eq(s.scheduleEntries.id, slotId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "horario.removido",
        summary: `Retirou do horário a aula de ${off.discipline} (turma ${off.classCode}): ${slotText(slot, room)}`,
        entityType: "horario",
        entityId: off.classGroupId,
      },
      tx,
    );
  });
  return off.classGroupId;
}

/* ───────────────────────── Tests and exams ───────────────────────── */

/** The first clash of a test or exam with another of the same turma or in the same room. */
async function examClash(db: Pick<DB, "select">, tenantId: string, off: Offering, startsAt: Date, minutes: number, roomId: string | null, exceptId: string | null) {
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const sameDay = await db
    .select({
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      roomId: s.examSessions.roomId,
      room: s.rooms.name,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      discipline: s.disciplines.name,
    })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        // Anything that starts before this one ends and less than a day before it starts.
        gte(s.examSessions.startsAt, new Date(startsAt.getTime() - 24 * 3600_000)),
        lt(s.examSessions.startsAt, endsAt),
        exceptId ? ne(s.examSessions.id, exceptId) : undefined,
      ),
    );
  for (const o of sameDay) {
    const oEnd = new Date(o.startsAt.getTime() + o.durationMinutes * 60_000);
    if (!(o.startsAt < endsAt && startsAt < oEnd)) continue;
    const at = `${formatDate(o.startsAt)} às ${luandaParts(o.startsAt).time}`;
    if (o.classGroupId === off.classGroupId) return `A turma ${o.classCode} já tem prova de ${o.discipline} a ${at}.`;
    if (o.roomId && o.roomId === roomId) return `A sala ${o.room} já está reservada a ${at} para ${o.discipline} (turma ${o.classCode}).`;
  }
  return null;
}


/** Someone at a test: a docente (with their lecturer id) or a member of the Secretaria. */
type Person = { userId: string; lecturerId: string | null; name: string };

/**
 * Why someone can't be at a test or exam at this time, or null. For a
 * docente: a time they can't teach (weekly, in the semester the date falls
 * in, or that date only). For anyone: another test they give or watch over
 * then. Weekly lessons aren't counted: a test usually takes their place that day.
 */
async function personBusy(db: Pick<DB, "select">, tenantId: string, p: Person, startsAt: Date, minutes: number, exceptExamId: string | null) {
  const { date, time } = luandaParts(startsAt);
  const end = addMinutes(time, minutes) ?? "24:00";
  if (p.lecturerId) {
    const semesters = await db
      .select({ id: s.semesters.id })
      .from(s.semesters)
      .where(and(eq(s.semesters.tenantId, tenantId), lte(s.semesters.startsOn, date), gte(s.semesters.endsOn, date)));
    const away = await awayOn(db, tenantId, p.lecturerId, weekdayOfDate(date), semesters.map((x) => x.id), date);
    const a = away.find((x) => overlaps(time, end, hhmm(x.startsAt), hhmm(x.endsAt)));
    if (a) return awayText(p.name, a);
  }

  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const theirs = await db
    .select({
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      teaches: p.lecturerId ? sql<boolean>`coalesce(${s.offerings.lecturerId} = ${p.lecturerId}, false)` : sql<boolean>`false`,
    })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        gte(s.examSessions.startsAt, new Date(startsAt.getTime() - 24 * 3600_000)),
        lt(s.examSessions.startsAt, endsAt),
        exceptExamId ? ne(s.examSessions.id, exceptExamId) : undefined,
        or(
          p.lecturerId ? eq(s.offerings.lecturerId, p.lecturerId) : undefined,
          sql`exists (select 1 from exam_invigilators ei where ei.exam_id = ${s.examSessions.id} and ei.user_id = ${p.userId})`,
        ),
      ),
    );
  for (const o of theirs) {
    const oEnd = new Date(o.startsAt.getTime() + o.durationMinutes * 60_000);
    if (!(o.startsAt < endsAt && startsAt < oEnd)) continue;
    const at = `${formatDate(o.startsAt)} às ${luandaParts(o.startsAt).time}`;
    return o.teaches
      ? `${p.name} já tem a prova de ${o.discipline} (turma ${o.classCode}) a ${at}.`
      : `${p.name} já vigia a prova de ${o.discipline} (turma ${o.classCode}) a ${at}.`;
  }
  return null;
}

/** Where someone sees the tests they watch over: a docente in their timetable, the Secretaria under Horários. */
const invigilationHref = (role: string) => (role === "lecturer" ? "/docente/horario" : "/academico/horarios");

/** Everyone who needs to know about a test or exam, with where each sees it: the enrolled students, the docente and the invigilators. */
async function examAudience(
  db: Pick<DB, "select">,
  tenantId: string,
  off: Offering,
  watchers: { userId: string; role: string }[],
  epoch: "normal" | "recurso" | "especial",
) {
  // A recurso or época especial is news only to those admitted to it, once its pauta is open.
  const exam = { offeringId: sql`${off.id}::uuid`, epoch: sql`${epoch}::assessment_epoch` };
  const students = await db
    .select({ userId: s.students.userId })
    .from(s.offeringEnrollments)
    .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
    .where(and(eq(s.offeringEnrollments.tenantId, tenantId), eq(s.offeringEnrollments.offeringId, off.id), sitsExam(exam, s.offeringEnrollments.studentId)));
  const staff = new Map<string, string>();
  if (off.lecturerUserId) staff.set(off.lecturerUserId, "/docente/horario");
  for (const w of watchers) if (!staff.has(w.userId)) staff.set(w.userId, invigilationHref(w.role));
  return [...students.map((x) => ({ userId: x.userId, href: "/estudante/horario" })), ...[...staff].map(([userId, href]) => ({ userId, href }))];
}

async function invigilatorsOf(db: Pick<DB, "select">, examId: string) {
  return db
    .select({ userId: s.examInvigilators.userId, name: s.users.fullName, role: s.users.role })
    .from(s.examInvigilators)
    .innerJoin(s.users, eq(s.users.id, s.examInvigilators.userId))
    .where(eq(s.examInvigilators.examId, examId));
}

/** "Prova de frequência" is feminine, "Exame" masculine. */
const agree = (kind: "frequencia" | "exame", feminine: string) => (kind === "frequencia" ? feminine : feminine.replace(/a$/, "o"));

/**
 * The resit fees still owed follow their exam (recurso-fees.ts): re-dated for
 * each resit época named, inside the exam's transaction. Returns, per student
 * user, the sentences telling them; `notices` gets a notice of its own for
 * each student `told` won't cover.
 */
async function feesFollowExam(
  tx: Tx,
  viewer: Viewer,
  off: Offering,
  epochs: ("normal" | "recurso" | "especial")[],
  why: string,
) {
  const sentences = new Map<string, string[]>();
  for (const epoch of new Set(epochs)) {
    if (epoch === "normal") continue;
    const fees = await redateResitFees(tx, { tenantId: viewer.tenantId, actorUserId: viewer.userId, offeringId: off.id, epoch, why, now: new Date() });
    for (const f of fees) sentences.set(f.userId, [...(sentences.get(f.userId) ?? []), redatedNotice(epoch, f)]);
  }
  return sentences;
}

/** A notice of its own for each student whose fee moved but who wasn't told with the exam. */
function feeNotices(viewer: Viewer, off: Offering, sentences: Map<string, string[]>, told: Set<string>) {
  return [...sentences]
    .filter(([userId]) => !told.has(userId))
    .map(([userId, lines]) => ({
      tenantId: viewer.tenantId,
      userId,
      kind: "academico" as const,
      title: `Novo prazo da taxa do exame de ${off.discipline}`,
      body: lines.join(" "),
      href: "/estudante/notas",
    }));
}

const examWhen = (date: string, time: string, minutes: number, room: string | null | undefined) =>
  `${formatDate(date)}, das ${time} às ${addMinutes(time, minutes)}${room ? `, ${room}` : ""}`;

/**
 * Set a test or exam (examId null) or move one, with the people who watch
 * over it (user ids of docentes or Secretaria staff); the students, the
 * docente and the invigilators are told. Returns how many people watch over
 * it (the docente included) and how many its students need (0: not checked).
 */
export async function saveExam(viewer: Viewer, examId: string | null, offeringId: string, input: ExamInput, invigilatorIds: string[] = []) {
  const db = await getDb();
  const prepared = await prepareExam(db, viewer, offeringId, input, invigilatorIds);
  const { off, startsAt, watchers } = prepared;
  const per = await perInvigilator(db, viewer.tenantId);
  const { id: savedId, feesMoved } = await db.transaction((tx) => writeExam(tx, viewer, prepared, examId));
  // Students who also sit another test then: allowed, but said (only for a test to come).
  const clashes = startsAt >= new Date() ? await examStudentClashes(db, viewer.tenantId, [savedId]) : [];
  return {
    watching: (off.lecturerId ? 1 : 0) + watchers.length,
    needed: invigilatorsNeeded(off.enrolled, per),
    clashingStudents: new Set(clashes.map((c) => c.studentId)).size,
    feesMoved,
  };
}

export type PreparedExam = Awaited<ReturnType<typeof prepareExam>>;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** A test or exam as typed, checked against the form's rules, with its disciplina and invigilators: what writeExam needs. */
export async function prepareExam(db: DB, viewer: Viewer, offeringId: string, input: ExamInput, invigilatorIds: string[] = []) {
  assertMayManage(viewer);
  const parsed = parseExam(input);
  if ("errors" in parsed) throw new TimetableError("Corrija os campos assinalados.", parsed.errors);
  const exam = parsed.exam;
  const off = await loadOffering(db, viewer, offeringId);
  const startsAt = luandaInstant(exam.date, exam.time);
  const label = `${EXAM_KIND_LABEL[exam.kind]} de ${off.discipline}`;

  // The discipline's own docente is there anyway: not listed as an invigilator.
  const wanted = [...new Set(invigilatorIds.map((x) => x.trim()).filter(Boolean))].filter((x) => x !== off.lecturerUserId);
  if (wanted.some((x) => !UUID.test(x))) throw new TimetableError("Corrija os campos assinalados.", { invigilators: "Escolha os vigilantes da lista." });
  if (wanted.length > MAX_INVIGILATORS) throw new TimetableError("Corrija os campos assinalados.", { invigilators: `No máximo ${MAX_INVIGILATORS} vigilantes.` });
  const watchers = wanted.length ? await eligibleInvigilators(db, viewer, wanted) : [];
  if (watchers.length !== wanted.length) throw new TimetableError("Corrija os campos assinalados.", { invigilators: "Escolha os vigilantes da lista." });
  return { exam, off, startsAt, label, watchers };
}

/**
 * Set (examId null) or move a prepared test or exam inside a transaction:
 * the room, the day, the turma's, the room's, the docente's and the
 * invigilators' clashes are checked under the timetable lock, and everyone
 * concerned is told (the students only if `tellStudents`, for a resit whose
 * admission notice already gives the date). Returns its id and when it is.
 */
export async function writeExam(tx: Tx, viewer: Viewer, prepared: PreparedExam, examId: string | null, opts: { tellStudents?: boolean } = {}) {
  const { exam, off, startsAt, label, watchers } = prepared;
  const tellStudents = opts.tellStudents ?? true;
  await lockTimetable(tx, viewer.tenantId);
  let before: typeof s.examSessions.$inferSelect | undefined;
  if (examId) {
    if (!UUID.test(examId)) throw new TimetableError("Prova não encontrada.");
    [before] = await tx.select().from(s.examSessions).where(and(eq(s.examSessions.id, examId), eq(s.examSessions.tenantId, viewer.tenantId)));
    if (!before || before.offeringId !== off.id) throw new TimetableError("Prova não encontrada.");
  }
  const room = await bookableRoom(tx, viewer.tenantId, exam.roomId, before?.roomId, off);
  // Not on a day without lessons (feriado, pausa) of the university or the turma's faculty.
  const [closed] = await tx
    .select({ label: s.teachingBreaks.label })
    .from(s.teachingBreaks)
    .where(
      and(
        eq(s.teachingBreaks.tenantId, viewer.tenantId),
        lte(s.teachingBreaks.startsOn, exam.date),
        gte(s.teachingBreaks.endsOn, exam.date),
        or(
          isNull(s.teachingBreaks.facultyId),
          sql`${s.teachingBreaks.facultyId} = (select d.faculty_id from courses c join departments d on d.id = c.department_id where c.id = ${off.courseId})`,
        ),
      ),
    );
  if (closed) throw new TimetableError("Corrija os campos assinalados.", { date: `${formatDate(exam.date)} não tem aulas nem provas: ${closed.label}.` });
  const clash = await examClash(tx, viewer.tenantId, off, startsAt, exam.durationMinutes, exam.roomId, examId);
  if (clash) throw new TimetableError(clash);
  if (off.lecturerId && off.lecturerUserId) {
    const docente = { userId: off.lecturerUserId, lecturerId: off.lecturerId, name: off.lecturerName ?? "O docente" };
    const busy = await personBusy(tx, viewer.tenantId, docente, startsAt, exam.durationMinutes, examId);
    if (busy) throw new TimetableError(busy);
  }
  for (const w of watchers) {
    const busy = await personBusy(tx, viewer.tenantId, w, startsAt, exam.durationMinutes, examId);
    if (busy) throw new TimetableError(`Vigilância: ${busy}`, { invigilators: `${w.name} não pode vigiar a essa hora.` });
  }

  const values = { kind: exam.kind, epoch: exam.epoch, startsAt, durationMinutes: exam.durationMinutes, roomId: exam.roomId };
  let id = before?.id;
  if (before) await tx.update(s.examSessions).set(values).where(eq(s.examSessions.id, before.id));
  else [{ id }] = await tx.insert(s.examSessions).values({ ...values, tenantId: viewer.tenantId, offeringId: off.id }).returning({ id: s.examSessions.id });

  const had = before ? await invigilatorsOf(tx, before.id) : [];
  const added = watchers.filter((w) => !had.some((h) => h.userId === w.userId));
  const removed = had.filter((h) => !watchers.some((w) => w.userId === h.userId));
  if (removed.length) {
    await tx.delete(s.examInvigilators).where(and(eq(s.examInvigilators.examId, id!), inArray(s.examInvigilators.userId, removed.map((r) => r.userId))));
  }
  if (added.length) {
    await tx.insert(s.examInvigilators).values(added.map((w) => ({ tenantId: viewer.tenantId, examId: id!, userId: w.userId, assignedBy: viewer.userId })));
  }

  const now = examWhen(exam.date, exam.time, exam.durationMinutes, room?.name);
  let was: string | null = null;
  if (before) {
    const p = luandaParts(before.startsAt);
    was = examWhen(p.date, p.time, before.durationMinutes, await roomName(tx, before.roomId));
  }
  const moved = !before || was !== now || before.kind !== exam.kind || before.epoch !== exam.epoch;
  const notices: (typeof s.notifications.$inferInsert)[] = [];
  let feesMoved = 0;
  if (moved) {
    // The resit fees still owed follow the exam, told with it.
    const why = before ? `${label} passou para ${now}` : `${label} ${agree(exam.kind, "marcada")} para ${now}`;
    const fees = await feesFollowExam(tx, viewer, off, [exam.epoch, ...(before ? [before.epoch] : [])], why);
    feesMoved = [...fees.values()].reduce((n, lines) => n + lines.length, 0);
    const told = new Set<string>();
    // Everyone, invigilators included (new ones hear it here).
    for (const { userId, href } of await examAudience(tx, viewer.tenantId, off, watchers, exam.epoch)) {
      if (!tellStudents && href === "/estudante/horario") continue;
      const fee = href === "/estudante/horario" ? fees.get(userId) : undefined;
      if (fee) told.add(userId);
      notices.push({
        tenantId: viewer.tenantId,
        userId,
        kind: "academico",
        title: before ? `${label}: nova data` : `${label} ${agree(exam.kind, "marcada")}`,
        body: [
          before ? `Passou para ${now} (era ${was}).` : `${now}.`,
          `${EPOCH_LABEL[exam.epoch]}, turma ${off.classCode}.`,
          ...(fee ?? []),
        ].join(" "),
        href,
      });
    }
    notices.push(...feeNotices(viewer, off, fees, told));
  } else {
    for (const w of added) {
      notices.push({ tenantId: viewer.tenantId, userId: w.userId, kind: "academico", title: `Vigilância: ${label}`, body: `${now}. Turma ${off.classCode}.`, href: invigilationHref(w.role) });
    }
  }
  for (const r of removed) {
    notices.push({
      tenantId: viewer.tenantId,
      userId: r.userId,
      kind: "academico",
      title: `Já não vigia: ${label}`,
      body: `${was ?? now}. Turma ${off.classCode}.`,
      href: invigilationHref(r.role),
    });
  }
  if (notices.length) await tx.insert(s.notifications).values(notices);

  if (!moved && !added.length && !removed.length) return { id: id!, when: now, feesMoved }; // nothing changed
  const who = added.length || removed.length ? `; vigilantes: ${watchers.map((w) => w.name).join(", ") || "nenhum"}` : "";
  await recordAudit(
    {
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: before ? "prova.alterada" : "prova.marcada",
      summary: before
        ? moved
          ? `Mudou ${label.toLowerCase()} (turma ${off.classCode}) de ${was} para ${now}${who}`
          : `Mudou os vigilantes de ${label.toLowerCase()} (turma ${off.classCode}, ${now})${who}`
        : `Marcou ${label.toLowerCase()} (turma ${off.classCode}): ${now}${who}`,
      entityType: "horario",
      entityId: off.classGroupId,
    },
    tx,
  );
  return { id: id!, when: now, feesMoved };
}

export async function deleteExam(viewer: Viewer, examId: string) {
  assertMayManage(viewer);
  if (!UUID.test(examId)) throw new TimetableError("Prova não encontrada.");
  const db = await getDb();
  const [exam] = await db.select().from(s.examSessions).where(and(eq(s.examSessions.id, examId), eq(s.examSessions.tenantId, viewer.tenantId)));
  if (!exam) throw new TimetableError("Prova não encontrada.");
  const off = await loadOffering(db, viewer, exam.offeringId);
  const p = luandaParts(exam.startsAt);
  const at = examWhen(p.date, p.time, exam.durationMinutes, await roomName(db, exam.roomId));
  const label = `${EXAM_KIND_LABEL[exam.kind]} de ${off.discipline}`;
  const feesMoved = await db.transaction(async (tx) => {
    const watchers = await invigilatorsOf(tx, examId);
    await tx.delete(s.examSessions).where(eq(s.examSessions.id, examId));
    // The resit fees still owed follow it (a week from their charge, without an exam).
    const fees = await feesFollowExam(tx, viewer, off, [exam.epoch], `${label} ${agree(exam.kind, "desmarcada")} (era ${at})`);
    const told = new Set<string>();
    const notices: (typeof s.notifications.$inferInsert)[] = [];
    // Only a test still to come is news to anyone.
    if (exam.startsAt > new Date()) {
      for (const { userId, href } of await examAudience(tx, viewer.tenantId, off, watchers, exam.epoch)) {
        const fee = href === "/estudante/horario" ? fees.get(userId) : undefined;
        if (fee) told.add(userId);
        notices.push({
          tenantId: viewer.tenantId,
          userId,
          kind: "academico",
          title: `${label}: ${agree(exam.kind, "desmarcada")}`,
          body: [`${exam.kind === "frequencia" ? "A prova" : "O exame"} de ${at} foi ${agree(exam.kind, "desmarcada")}. A nova data será anunciada.`, ...(fee ?? [])].join(" "),
          href,
        });
      }
    }
    notices.push(...feeNotices(viewer, off, fees, told));
    if (notices.length) await tx.insert(s.notifications).values(notices);
    const moved = [...fees.values()].reduce((n, lines) => n + lines.length, 0);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "prova.anulada",
        summary: `Desmarcou ${label.toLowerCase()} (turma ${off.classCode}) de ${at}`,
        entityType: "horario",
        entityId: off.classGroupId,
      },
      tx,
    );
    return moved;
  });
  return { classGroupId: off.classGroupId, feesMoved };
}

/* ───────────────────────── Invigilators ───────────────────────── */

/** Docentes the viewer's âmbito reaches: those teaching one of its courses, or in one of its faculty's departments. */
function lecturerInScope(viewer: Viewer): SQL | undefined {
  const course = courseInScope(viewer, s.classGroups.courseId);
  if (!course) return undefined;
  const teaches = sql`exists (select 1 from ${s.offerings} join ${s.classGroups} on ${s.classGroups.id} = ${s.offerings.classGroupId} where ${s.offerings.lecturerId} = ${s.lecturers.id} and ${course})`;
  if (!viewer.scopeFacultyId) return teaches;
  return sql`(${teaches} or ${s.lecturers.departmentId} in (select d.id from departments d where d.faculty_id = ${viewer.scopeFacultyId}))`;
}

/**
 * Who may watch over tests: active docentes in the viewer's âmbito, and the
 * Secretaria staff of the whole university or of the viewer's faculty (or one
 * of its courses). `only`: just these user ids.
 */
async function eligibleInvigilators(db: Pick<DB, "select">, viewer: Viewer, only?: string[]): Promise<(Person & { role: string })[]> {
  const faculty = await viewerFaculty(db, viewer);
  const staffInScope =
    faculty === undefined
      ? undefined
      : or(
          and(isNull(s.users.scopeFacultyId), isNull(s.users.scopeCourseId)),
          faculty ? eq(s.users.scopeFacultyId, faculty) : undefined,
          faculty ? sql`${s.users.scopeCourseId} in (select c.id from courses c join departments d on d.id = c.department_id where d.faculty_id = ${faculty})` : undefined,
        );
  const rows = await db
    .select({ userId: s.users.id, lecturerId: s.lecturers.id, name: s.users.fullName, role: s.users.role })
    .from(s.users)
    .leftJoin(s.lecturers, eq(s.lecturers.userId, s.users.id))
    .where(
      and(
        eq(s.users.tenantId, viewer.tenantId),
        eq(s.users.status, "activo"),
        only ? inArray(s.users.id, only) : undefined,
        or(
          and(eq(s.users.role, "lecturer"), sql`${s.lecturers.id} is not null`, lecturerInScope(viewer)),
          and(eq(s.users.role, "academic_admin"), staffInScope),
        ),
      ),
    )
    .orderBy(asc(s.users.fullName));
  return rows.map((r) => ({ ...r, lecturerId: r.role === "lecturer" ? r.lecturerId : null }));
}

/** People the viewer may pick to watch over a test: docentes and Secretaria staff, with what they are. */
export async function listInvigilatorChoices(viewer: Viewer) {
  assertMayManage(viewer);
  const db = await getDb();
  const people = await eligibleInvigilators(db, viewer);
  return people.map((p) => ({ id: p.userId, name: p.name, kind: p.role === "lecturer" ? "Docente" : ROLE_LABEL.academic_admin }));
}

/** The tests and exams to come that the signed-in person watches over (docentes see theirs in their own timetable). */
export async function listMyInvigilations(viewer: Viewer) {
  const db = await getDb();
  const rows = await db
    .select({
      id: s.examSessions.id,
      kind: s.examSessions.kind,
      epoch: s.examSessions.epoch,
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      room: s.rooms.name,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      classGroupId: s.offerings.classGroupId,
      semesterId: s.offerings.semesterId,
      enrolled: enrolledIn,
    })
    .from(s.examInvigilators)
    .innerJoin(s.examSessions, eq(s.examSessions.id, s.examInvigilators.examId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .where(and(eq(s.examInvigilators.tenantId, viewer.tenantId), eq(s.examInvigilators.userId, viewer.userId), gte(s.examSessions.startsAt, new Date())))
    .orderBy(asc(s.examSessions.startsAt))
    .limit(20);
  return rows.map((r) => ({ ...r, ...luandaParts(r.startsAt) }));
}

/* ───────────────────────── Rooms outgrown by enrolment ───────────────────────── */

/**
 * After students are enrolled (`added`: offering id → how many), tell the
 * staff who keep that turma's timetable about every lesson this semester or
 * test to come whose room the discipline has just outgrown. Only the step
 * over the line is news: later enrolments in an already-full room aren't.
 */
export async function notifyOutgrownRooms(tx: Pick<DB, "select" | "insert">, tenantId: string, added: Map<string, number>) {
  const ids = [...added.keys()];
  if (!ids.length) return 0;
  const base = {
    offeringId: s.offerings.id,
    discipline: s.disciplines.name,
    classCode: s.classGroups.code,
    classGroupId: s.classGroups.id,
    semesterId: s.offerings.semesterId,
    courseId: s.classGroups.courseId,
    facultyId: s.departments.facultyId,
    enrolled: enrolledIn,
    room: s.rooms.name,
    capacity: s.rooms.capacity,
  };
  const lessons = await tx
    .select({ ...base, weekday: s.scheduleEntries.weekday, startsAt: s.scheduleEntries.startsAt, endsAt: s.scheduleEntries.endsAt })
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(and(eq(s.scheduleEntries.tenantId, tenantId), inArray(s.offerings.id, ids), liveSemester(s.offerings.semesterId)));
  const exams = await tx
    .select({ ...base, kind: s.examSessions.kind, at: s.examSessions.startsAt })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(and(eq(s.examSessions.tenantId, tenantId), inArray(s.offerings.id, ids), gte(s.examSessions.startsAt, new Date())));

  const crossed = (b: { offeringId: string; enrolled: number; capacity: number | null }) =>
    b.capacity !== null && b.enrolled > b.capacity && b.enrolled - (added.get(b.offeringId) ?? 0) <= b.capacity;
  const items = [
    ...lessons.filter(crossed).map((b) => ({ ...b, what: `aula de ${when(b.weekday, b.startsAt, b.endsAt)}` })),
    ...exams.filter(crossed).map((b) => ({ ...b, what: `${EXAM_KIND_LABEL[b.kind].toLowerCase()} de ${formatDate(b.at)} às ${luandaParts(b.at).time}` })),
  ];
  if (!items.length) return 0;

  const staff = await tx
    .select({ id: s.users.id, role: s.users.role, grants: s.users.grants, scopeFacultyId: s.users.scopeFacultyId, scopeCourseId: s.users.scopeCourseId })
    .from(s.users)
    .where(and(eq(s.users.tenantId, tenantId), eq(s.users.status, "activo"), ne(s.users.role, "student")));
  const keepers = staff.filter((u) => can(u, "horarios.gerir"));

  // One notice per person and turma, listing what no longer fits.
  const byGroup = new Map<string, typeof items>();
  for (const i of items) byGroup.set(i.classGroupId, [...(byGroup.get(i.classGroupId) ?? []), i]);
  const notices: (typeof s.notifications.$inferInsert)[] = [];
  for (const list of byGroup.values()) {
    const g = list[0];
    const body = list.map((i) => `${i.discipline}, ${i.what}: ${i.enrolled} inscritos, ${i.room} com ${seats(i.capacity!)}`).join("; ");
    for (const u of keepers) {
      if (u.scopeCourseId ? u.scopeCourseId !== g.courseId : u.scopeFacultyId ? u.scopeFacultyId !== g.facultyId : false) continue;
      notices.push({
        tenantId,
        userId: u.id,
        kind: "academico",
        title: `Turma ${g.classCode}: ${list.length === 1 ? "sala pequena demais" : "salas pequenas demais"}`,
        body: `Com as últimas inscrições, já não cabem: ${body}. Escolha outra sala no horário da turma.`,
        href: `/academico/horarios?semestre=${g.semesterId}&turma=${g.classGroupId}`,
      });
    }
  }
  if (notices.length) await tx.insert(s.notifications).values(notices);
  return items.length;
}

/* ───────────────────────── Docentes' availability ───────────────────────── */

/** The docente whose availability is being changed: the viewer (lecturerId null) or, for the Secretaria, one in its âmbito. */
export async function lecturerFor(db: Pick<DB, "select">, viewer: Viewer, lecturerId: string | null) {
  const cols = { id: s.lecturers.id, userId: s.lecturers.userId, name: s.users.fullName };
  if (lecturerId === null) {
    const [me] = await db
      .select(cols)
      .from(s.lecturers)
      .innerJoin(s.users, eq(s.users.id, s.lecturers.userId))
      .where(and(eq(s.lecturers.userId, viewer.userId), eq(s.lecturers.tenantId, viewer.tenantId)));
    if (!me) throw new TimetableError("Só um docente pode indicar a sua disponibilidade.");
    return { ...me, self: true };
  }
  assertMayManage(viewer);
  if (!UUID.test(lecturerId)) throw new TimetableError("Escolha o docente.", { lecturerId: "Escolha o docente." });
  const [them] = await db
    .select(cols)
    .from(s.lecturers)
    .innerJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.lecturers.id, lecturerId), eq(s.lecturers.tenantId, viewer.tenantId), lecturerInScope(viewer)));
  if (!them) throw new TimetableError("Docente não encontrado no seu âmbito.");
  return { ...them, self: them.userId === viewer.userId };
}

type PeriodRow = typeof s.lecturerUnavailability.$inferSelect;

/** Periods still to matter: every weekly one, and single days from today on. */
const notPast = () => or(isNull(s.lecturerUnavailability.onDate), gte(s.lecturerUnavailability.onDate, todayInLuanda()));

/** "segunda das 08:00 às 12:00", or "a 12/01/2027, das 08:00 às 12:00" for a single day. */
const periodText = (p: { weekday: number; startsAt: string; endsAt: string; onDate?: string | null }) =>
  p.onDate ? `a ${formatDate(p.onDate)}, das ${hhmm(p.startsAt)} às ${hhmm(p.endsAt)}` : when(p.weekday, p.startsAt, p.endsAt);

async function withSemesterLabels(db: Pick<DB, "select">, periods: PeriodRow[]) {
  const ids = [...new Set(periods.map((p) => p.semesterId).filter((x): x is string => !!x))];
  const labels = ids.length
    ? await db
        .select({ id: s.semesters.id, label: s.semesters.label, academicYear: s.academicYears.label })
        .from(s.semesters)
        .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
        .where(inArray(s.semesters.id, ids))
    : [];
  return periods.map((p) => {
    const sem = labels.find((l) => l.id === p.semesterId);
    return {
      id: p.id,
      lecturerId: p.lecturerId,
      weekday: p.weekday,
      startsAt: hhmm(p.startsAt),
      endsAt: hhmm(p.endsAt),
      note: p.note,
      semesterId: p.semesterId,
      semester: sem ? `${sem.academicYear}, ${sem.label}` : null,
      onDate: p.onDate,
    };
  });
}

/** Weekly periods by day and time, then single days by date. */
const periodOrder = [sql`${s.lecturerUnavailability.onDate} nulls first`, asc(s.lecturerUnavailability.weekday), asc(s.lecturerUnavailability.startsAt)];

/** Every docente in the viewer's âmbito, with the times they can't teach and how many lessons they give this semester. */
export async function listLecturerAvailability(viewer: Viewer) {
  assertMayManage(viewer);
  const db = await getDb();
  const lecturers = await db
    .select({
      id: s.lecturers.id,
      name: s.users.fullName,
      title: s.lecturers.academicTitle,
      department: s.departments.name,
      lessons: sql<number>`(select count(*) from schedule_entries se join offerings o on o.id = se.offering_id join semesters sm on sm.id = o.semester_id where o.lecturer_id = ${s.lecturers.id} and sm.is_current)::int`,
    })
    .from(s.lecturers)
    .innerJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .leftJoin(s.departments, eq(s.departments.id, s.lecturers.departmentId))
    .where(and(eq(s.lecturers.tenantId, viewer.tenantId), lecturerInScope(viewer)))
    .orderBy(asc(s.users.fullName));
  const ids = lecturers.map((l) => l.id);
  const periods = ids.length
    ? await withSemesterLabels(
        db,
        await db
          .select()
          .from(s.lecturerUnavailability)
          .where(and(inArray(s.lecturerUnavailability.lecturerId, ids), notPast()))
          .orderBy(...periodOrder),
      )
    : [];
  return lecturers.map((l) => ({ ...l, periods: periods.filter((p) => p.lecturerId === l.id) }));
}

/**
 * Say a docente can't teach at a time: every week (every semester, or one),
 * or one date (lecturerId null: the viewer, a docente, about themself). A
 * weekly period can't cover a lesson already timetabled; neither kind can
 * cover a test of theirs, or one they watch over, still to come.
 */
export async function addUnavailability(viewer: Viewer, lecturerId: string | null, input: UnavailabilityInput) {
  const parsed = parseUnavailability(input);
  if ("errors" in parsed) throw new TimetableError("Corrija os campos assinalados.", parsed.errors);
  const p = parsed.period;
  if (p.onDate && p.onDate < todayInLuanda()) throw new TimetableError("Corrija os campos assinalados.", { onDate: "Escolha hoje ou um dia a seguir." });
  const db = await getDb();
  const lecturer = await lecturerFor(db, viewer, lecturerId);
  const semesters = await db
    .select({ id: s.semesters.id, startsOn: s.semesters.startsOn, endsOn: s.semesters.endsOn })
    .from(s.semesters)
    .where(eq(s.semesters.tenantId, viewer.tenantId));
  const semester = p.semesterId ? semesters.find((x) => x.id === p.semesterId && x.endsOn >= todayInLuanda()) : undefined;
  if (p.semesterId && !semester) throw new TimetableError("Corrija os campos assinalados.", { semesterId: "Escolha um semestre em curso ou por começar." });
  const inSemester = (date: string, semesterId: string | null) => {
    if (!semesterId) return true;
    const sem = semesters.find((x) => x.id === semesterId);
    return !!sem && date >= sem.startsOn && date <= sem.endsOn;
  };
  // Whether two periods can fall on the same day.
  const sameDay = (a: { onDate: string | null; semesterId: string | null }, b: { onDate: string | null; semesterId: string | null }) => {
    if (a.onDate && b.onDate) return a.onDate === b.onDate;
    if (a.onDate) return inSemester(a.onDate, b.semesterId);
    if (b.onDate) return inSemester(b.onDate, a.semesterId);
    return !a.semesterId || !b.semesterId || a.semesterId === b.semesterId;
  };

  const they = lecturer.self ? "Tem" : `${lecturer.name} tem`;
  const fix = lecturer.self ? "Peça à Secretaria que a mude primeiro." : "Mude-a primeiro.";
  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    const mine = await tx
      .select()
      .from(s.lecturerUnavailability)
      .where(and(eq(s.lecturerUnavailability.lecturerId, lecturer.id), eq(s.lecturerUnavailability.weekday, p.weekday), notPast()));
    const dup = mine.find((x) => overlaps(p.startsAt, p.endsAt, hhmm(x.startsAt), hhmm(x.endsAt)) && sameDay(x, p));
    if (dup) throw new TimetableError(`Já está indicado ${periodText(dup)}. Retire esse período primeiro se o quiser mudar.`);

    // A weekly lesson already timetabled then must move first, or the timetable and the docente would disagree.
    // (A single day off just means that day's lesson doesn't happen.)
    if (!p.onDate) {
      const lessons = await tx
        .select({ startsAt: s.scheduleEntries.startsAt, endsAt: s.scheduleEntries.endsAt, discipline: s.disciplines.name, classCode: s.classGroups.code })
        .from(s.scheduleEntries)
        .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
        .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
        .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
        .where(
          and(
            eq(s.offerings.lecturerId, lecturer.id),
            eq(s.scheduleEntries.weekday, p.weekday),
            semester ? eq(s.offerings.semesterId, semester.id) : liveSemester(s.offerings.semesterId),
          ),
        );
      const busy = lessons.find((x) => overlaps(p.startsAt, p.endsAt, hhmm(x.startsAt), hhmm(x.endsAt)));
      if (busy) throw new TimetableError(`${they} aula de ${busy.discipline} (turma ${busy.classCode}) ${when(p.weekday, busy.startsAt, busy.endsAt)}. ${fix}`);
    }

    // So must a test or invigilation still to come then.
    const exams = await tx
      .select({
        startsAt: s.examSessions.startsAt,
        durationMinutes: s.examSessions.durationMinutes,
        discipline: s.disciplines.name,
        classCode: s.classGroups.code,
        teaches: sql<boolean>`coalesce(${s.offerings.lecturerId} = ${lecturer.id}, false)`,
      })
      .from(s.examSessions)
      .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
      .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
      .where(
        and(
          eq(s.examSessions.tenantId, viewer.tenantId),
          gte(s.examSessions.startsAt, new Date()),
          or(
            eq(s.offerings.lecturerId, lecturer.id),
            sql`exists (select 1 from exam_invigilators ei where ei.exam_id = ${s.examSessions.id} and ei.user_id = ${lecturer.userId})`,
          ),
        ),
      );
    for (const e of exams) {
      const { date, time } = luandaParts(e.startsAt);
      if (p.onDate ? date !== p.onDate : weekdayOfDate(date) !== p.weekday || (semester && (date < semester.startsOn || date > semester.endsOn))) continue;
      if (!overlaps(p.startsAt, p.endsAt, time, addMinutes(time, e.durationMinutes) ?? "24:00")) continue;
      const what = e.teaches ? `${they} a prova` : `${lecturer.self ? "Vigia" : `${lecturer.name} vigia`} a prova`;
      throw new TimetableError(`${what} de ${e.discipline} (turma ${e.classCode}) a ${formatDate(date)} às ${time}. ${fix}`);
    }

    await tx.insert(s.lecturerUnavailability).values({ ...p, tenantId: viewer.tenantId, lecturerId: lecturer.id, createdBy: viewer.userId });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "indisponibilidade.marcada",
        summary: `${lecturer.self ? "Indicou que não pode dar aulas" : `Indicou que ${lecturer.name} não pode dar aulas`} ${periodText(p)}${p.note ? ` (${p.note})` : ""}${semester ? ", só num semestre" : ""}`,
        entityType: "docente",
        entityId: lecturer.id,
      },
      tx,
    );
  });
}

/** Remove a time a docente can't teach: their own, or, for the Secretaria, any in its âmbito. */
export async function removeUnavailability(viewer: Viewer, periodId: string) {
  if (!UUID.test(periodId)) throw new TimetableError("Período não encontrado.");
  const db = await getDb();
  const [period] = await db
    .select({
      lecturerId: s.lecturerUnavailability.lecturerId,
      userId: s.lecturers.userId,
      weekday: s.lecturerUnavailability.weekday,
      startsAt: s.lecturerUnavailability.startsAt,
      endsAt: s.lecturerUnavailability.endsAt,
      onDate: s.lecturerUnavailability.onDate,
    })
    .from(s.lecturerUnavailability)
    .innerJoin(s.lecturers, eq(s.lecturers.id, s.lecturerUnavailability.lecturerId))
    .where(and(eq(s.lecturerUnavailability.id, periodId), eq(s.lecturerUnavailability.tenantId, viewer.tenantId)));
  if (!period) throw new TimetableError("Período não encontrado.");
  const lecturer = await lecturerFor(db, viewer, period.userId === viewer.userId ? null : period.lecturerId);
  await db.transaction(async (tx) => {
    await tx.delete(s.lecturerUnavailability).where(eq(s.lecturerUnavailability.id, periodId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "indisponibilidade.removida",
        summary: `${lecturer.self ? "Voltou a estar disponível" : `${lecturer.name} voltou a estar disponível`} ${periodText(period)}`,
        entityType: "docente",
        entityId: lecturer.id,
      },
      tx,
    );
  });
}

/* ───────────────────────── The docente's own timetable ───────────────────────── */

/**
 * The signed-in docente's week this semester (every turma), the tests and
 * exams to come of their disciplines and those they invigilate, and the times
 * they can't teach (weekly ones, and single days from today on).
 */
export async function getTeachingTimetable(viewer: Viewer) {
  if (viewer.role !== "lecturer") throw new TimetableError("Só para docentes.");
  const db = await getDb();
  const [me] = await db
    .select({ id: s.lecturers.id })
    .from(s.lecturers)
    .where(and(eq(s.lecturers.userId, viewer.userId), eq(s.lecturers.tenantId, viewer.tenantId)));
  const [semester] = await db
    .select({ id: s.semesters.id, label: s.semesters.label, academicYear: s.academicYears.label })
    .from(s.semesters)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.semesters.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true)));
  const institution = await institutionName(db, viewer.tenantId);
  if (!me) return { institution, semester: semester ?? null, slots: [], exams: [], periods: [] };

  const slots = semester
    ? await db
        .select({
          id: s.scheduleEntries.id,
          weekday: s.scheduleEntries.weekday,
          startsAt: s.scheduleEntries.startsAt,
          endsAt: s.scheduleEntries.endsAt,
          kind: s.scheduleEntries.kind,
          room: s.rooms.name,
          discipline: s.disciplines.name,
          classCode: s.classGroups.code,
        })
        .from(s.scheduleEntries)
        .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
        .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
        .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
        .leftJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
        .where(and(eq(s.scheduleEntries.tenantId, viewer.tenantId), eq(s.offerings.lecturerId, me.id), eq(s.offerings.semesterId, semester.id)))
        .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt))
    : [];
  const exams = await db
    .select({
      id: s.examSessions.id,
      kind: s.examSessions.kind,
      epoch: s.examSessions.epoch,
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      room: s.rooms.name,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      enrolled: enrolledIn,
      invigilating: sql<boolean>`${s.offerings.lecturerId} is distinct from ${me.id}`,
    })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .where(
      and(
        eq(s.examSessions.tenantId, viewer.tenantId),
        gte(s.examSessions.startsAt, new Date()),
        or(eq(s.offerings.lecturerId, me.id), sql`exists (select 1 from exam_invigilators ei where ei.exam_id = ${s.examSessions.id} and ei.user_id = ${viewer.userId})`),
      ),
    )
    .orderBy(asc(s.examSessions.startsAt))
    .limit(30);
  const periods = await withSemesterLabels(
    db,
    await db
      .select()
      .from(s.lecturerUnavailability)
      .where(and(eq(s.lecturerUnavailability.lecturerId, me.id), notPast()))
      .orderBy(...periodOrder),
  );

  return {
    institution,
    semester: semester ?? null,
    slots: slots.map((x) => ({ ...x, startsAt: hhmm(x.startsAt), endsAt: hhmm(x.endsAt) })),
    exams,
    periods,
  };
}
