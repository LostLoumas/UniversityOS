import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { addDays, hhmm } from "@/lib/attendance";
import { breakDates, closedDays, daysBetween, parseBreak, parseCancellation, BREAK_KIND_LABEL, type BreakInput, type CancellationInput } from "@/lib/calendar";
import { nationalHolidaysBetween } from "@/lib/holidays";
import { formatDate, todayInLuanda, WEEKDAYS } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { LESSON_KIND_LABEL, overlaps, weekdayOfDate } from "@/lib/timetable";
import { courseInScope, isCourseInScope } from "./scope";
import { lecturerFor, viewerFaculty } from "./timetable";

/**
 * The lesson calendar: days without lessons and cancelled lessons.
 *
 * - The Secretaria (`horarios.gerir`) marks days or stretches without lessons
 *   (feriados, pausas lectivas) for the whole university or one faculty; staff
 *   limited to a faculty or course mark and remove only their faculty's. A day
 *   that already has a recorded lesson or a test can't be marked: the lesson
 *   or the test would contradict it.
 * - A weekly lesson is cancelled on one date by its docente or by the
 *   Secretaria within its âmbito, with a reason the students are given; from
 *   today on, or up to two weeks back for a lesson that wasn't given (so it
 *   stops being asked for a roll call). A lesson with a roll call can't be
 *   cancelled. Its students are told, and so is the docente when the
 *   Secretaria cancels. A cancellation from today on can be undone, and the
 *   students are told the lesson is on after all.
 * - Lessons to come (the absence allowance) and the roll calls asked of the
 *   docente skip both; a roll call can't be opened for a cancelled lesson or
 *   on a day without lessons.
 */

export class CalendarError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How far back a lesson not given may still be cancelled: the roll calls the docente is asked for. */
export const CANCEL_BACK_DAYS = 14;

/** How far ahead students and docentes are shown the calendar's changes. */
const AHEAD_DAYS = 60;

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/** Same lock as the timetable's: a day can't be closed while a test is being set on it. */
async function lockTimetable(tx: Pick<DB, "execute">, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`horarios:${tenantId}`}))`);
}

/** "segunda, 07/12/2026, das 08:00 às 09:30" */
const lessonWhen = (date: string, startsAt: string, endsAt: string) =>
  `${WEEKDAYS[weekdayOfDate(date)].toLowerCase()}, ${formatDate(date)}, das ${hhmm(startsAt)} às ${hhmm(endsAt)}`;

/* ───────────────────────── Used by the other modules ───────────────────────── */

/** Days without lessons that overlap [from, until], for the whole university and for any faculty. */
export async function breaksBetween(db: Pick<DB, "select">, tenantId: string, from: string, until: string) {
  return db
    .select({
      id: s.teachingBreaks.id,
      startsOn: s.teachingBreaks.startsOn,
      endsOn: s.teachingBreaks.endsOn,
      label: s.teachingBreaks.label,
      kind: s.teachingBreaks.kind,
      facultyId: s.teachingBreaks.facultyId,
    })
    .from(s.teachingBreaks)
    .where(and(eq(s.teachingBreaks.tenantId, tenantId), lte(s.teachingBreaks.startsOn, until), gte(s.teachingBreaks.endsOn, from)))
    .orderBy(asc(s.teachingBreaks.startsOn));
}

type BreakRow = Awaited<ReturnType<typeof breaksBetween>>[number];

/** The breaks that apply to a faculty's lessons: the university's and its own. */
export const breaksFor = (breaks: readonly BreakRow[], facultyId: string | null) => breaks.filter((b) => b.facultyId === null || b.facultyId === facultyId);

/** The break covering a date for a faculty's lessons, if any. */
export const breakOn = (breaks: readonly BreakRow[], facultyId: string | null, date: string) =>
  breaksFor(breaks, facultyId).find((b) => b.startsOn <= date && date <= b.endsOn) ?? null;

/** Cancelled lessons of these offerings in [from, until], with their slot's times. */
export async function cancellationsBetween(db: Pick<DB, "select">, tenantId: string, offeringIds: readonly string[], from: string, until: string) {
  if (!offeringIds.length) return [];
  return db
    .select({
      id: s.lessonCancellations.id,
      offeringId: s.lessonCancellations.offeringId,
      slotId: s.lessonCancellations.scheduleEntryId,
      onDate: s.lessonCancellations.onDate,
      reason: s.lessonCancellations.reason,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
    })
    .from(s.lessonCancellations)
    .innerJoin(s.scheduleEntries, eq(s.scheduleEntries.id, s.lessonCancellations.scheduleEntryId))
    .where(
      and(
        eq(s.lessonCancellations.tenantId, tenantId),
        inArray(s.lessonCancellations.offeringId, [...offeringIds]),
        gte(s.lessonCancellations.onDate, from),
        lte(s.lessonCancellations.onDate, until),
      ),
    );
}

/**
 * What the calendar takes out of an offering's timetable between two dates:
 * cancelled lessons ("YYYY-MM-DD HH:MM") and days without lessons, per offering.
 */
export async function calendarGaps(db: Pick<DB, "select">, tenantId: string, offeringIds: readonly string[], from: string, until: string) {
  const result = new Map<string, { cancelled: Set<string>; closed: Set<string> }>();
  if (!offeringIds.length || from > until) return result;
  const faculties = await db
    .select({ offeringId: s.offerings.id, facultyId: s.departments.facultyId })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(inArray(s.offerings.id, [...offeringIds]));
  const breaks = await breaksBetween(db, tenantId, from, until);
  const cancelled = await cancellationsBetween(db, tenantId, offeringIds, from, until);
  for (const o of faculties) {
    result.set(o.offeringId, {
      cancelled: new Set(cancelled.filter((c) => c.offeringId === o.offeringId).map((c) => `${c.onDate} ${hhmm(c.startsAt)}`)),
      closed: closedDays(breaksFor(breaks, o.facultyId), from, until),
    });
  }
  return result;
}

/* ───────────────────────── Days without lessons ───────────────────────── */

function assertMayManage(viewer: Viewer) {
  if (!can(viewer, "horarios.gerir")) throw new CalendarError("Sem permissão para gerir o calendário de aulas.");
}

/** Whether someone working in `faculty` (undefined: the whole university) may change a break of `breakFaculty`. */
const mayEditBreak = (faculty: string | null | undefined, breakFaculty: string | null) =>
  faculty === undefined || (breakFaculty !== null && breakFaculty === faculty);

/** Offerings a break of `facultyId` (null: everyone's) reaches: a condition on a course id column. */
const inFaculty = (facultyId: string | null, courseIdSql: ReturnType<typeof sql.raw>) =>
  facultyId ? sql`${courseIdSql} in (select c.id from courses c join departments d on d.id = c.department_id where d.faculty_id = ${facultyId})` : sql`true`;

/**
 * What a day without lessons from `from` to `until` (of `facultyId`, null:
 * everyone's) would contradict: lessons already recorded and tests, in date
 * order, lessons first on the same day.
 */
async function busyDays(tx: Pick<DB, "select">, tenantId: string, from: string, until: string, facultyId: string | null) {
  const given = await tx
    .select({
      date: s.attendanceSessions.sessionDate,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
    })
    .from(s.attendanceSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.attendanceSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.attendanceSessions.tenantId, tenantId),
        gte(s.attendanceSessions.sessionDate, from),
        lte(s.attendanceSessions.sessionDate, until),
        inFaculty(facultyId, sql.raw(`"disciplines"."course_id"`)),
      ),
    )
    .orderBy(asc(s.attendanceSessions.sessionDate), asc(s.classGroups.code));
  const tests = await tx
    .select({
      date: sql<string>`(${s.examSessions.startsAt} at time zone 'Africa/Luanda')::date::text`,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
    })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        sql`(${s.examSessions.startsAt} at time zone 'Africa/Luanda')::date between ${from}::date and ${until}::date`,
        inFaculty(facultyId, sql.raw(`"disciplines"."course_id"`)),
      ),
    )
    .orderBy(asc(s.examSessions.startsAt));
  return [...given.map((x) => ({ ...x, what: "aula" as const })), ...tests.map((x) => ({ ...x, what: "prova" as const }))].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.what === b.what ? 0 : a.what === "aula" ? -1 : 1),
  );
}

/** Mark a day or stretch without lessons. */
export async function addBreak(viewer: Viewer, input: BreakInput) {
  assertMayManage(viewer);
  const parsed = parseBreak(input);
  if ("errors" in parsed) throw new CalendarError("Corrija os campos assinalados.", parsed.errors);
  const b = parsed.value;
  const db = await getDb();
  const mine = await viewerFaculty(db, viewer);
  if (mine !== undefined) {
    if (b.facultyId === null) b.facultyId = mine;
    if (b.facultyId !== mine)
      throw new CalendarError("Corrija os campos assinalados.", {
        facultyId: "Só pode marcar dias sem aulas da sua faculdade.",
      });
  }
  let facultyName: string | null = null;
  if (b.facultyId) {
    const [f] = await db
      .select({ name: s.faculties.name })
      .from(s.faculties)
      .where(and(eq(s.faculties.id, b.facultyId), eq(s.faculties.tenantId, viewer.tenantId)));
    if (!f)
      throw new CalendarError("Corrija os campos assinalados.", {
        facultyId: "Escolha a faculdade da lista.",
      });
    facultyName = f.name;
  }

  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    const [same] = await tx
      .select({ id: s.teachingBreaks.id })
      .from(s.teachingBreaks)
      .where(
        and(
          eq(s.teachingBreaks.tenantId, viewer.tenantId),
          eq(s.teachingBreaks.startsOn, b.startsOn),
          eq(s.teachingBreaks.endsOn, b.endsOn),
          b.facultyId ? eq(s.teachingBreaks.facultyId, b.facultyId) : isNull(s.teachingBreaks.facultyId),
        ),
      );
    if (same) throw new CalendarError(`${breakDates(b)} já está marcado sem aulas.`);

    // A lesson already recorded on those days would contradict them, and so would a test.
    const busy = await busyDays(tx, viewer.tenantId, b.startsOn, b.endsOn, b.facultyId);
    const given = busy.find((x) => x.what === "aula");
    if (given) {
      throw new CalendarError(
        `Já há uma aula registada nesses dias: ${given.discipline} (turma ${given.classCode}) a ${formatDate(given.date)}. Um dia sem aulas não pode ter aulas registadas.`,
      );
    }
    const test = busy.find((x) => x.what === "prova");
    if (test) throw new CalendarError(`Há uma prova de ${test.discipline} (turma ${test.classCode}) a ${formatDate(test.date)}. Mude-a primeiro em Horários.`);

    const [row] = await tx
      .insert(s.teachingBreaks)
      .values({ ...b, tenantId: viewer.tenantId, createdBy: viewer.userId })
      .returning({ id: s.teachingBreaks.id });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "horario.dia_sem_aulas",
        summary: `Marcou ${breakDates(b)} sem aulas (${BREAK_KIND_LABEL[b.kind].toLowerCase()}: ${b.label})${facultyName ? ` na ${facultyName}` : ""}`,
        entityType: "calendario",
        entityId: row.id,
      },
      tx,
    );
  });
}

/** Take a day without lessons off the calendar: its weekly lessons happen again. */
export async function removeBreak(viewer: Viewer, breakId: string) {
  assertMayManage(viewer);
  if (!UUID.test(breakId)) throw new CalendarError("Dia não encontrado.");
  const db = await getDb();
  const [b] = await db
    .select()
    .from(s.teachingBreaks)
    .where(and(eq(s.teachingBreaks.id, breakId), eq(s.teachingBreaks.tenantId, viewer.tenantId)));
  if (!b) throw new CalendarError("Dia não encontrado.");
  if (!mayEditBreak(await viewerFaculty(db, viewer), b.facultyId))
    throw new CalendarError("Este dia é da universidade inteira ou de outra faculdade: só quem não tem âmbito o retira.");
  await db.transaction(async (tx) => {
    await tx.delete(s.teachingBreaks).where(eq(s.teachingBreaks.id, breakId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "horario.dia_sem_aulas_retirado",
        summary: `Retirou ${breakDates(b)} (${b.label}) dos dias sem aulas`,
        entityType: "calendario",
        entityId: b.id,
      },
      tx,
    );
  });
}

/* ───────────────────────── National holidays ───────────────────────── */

/** Where a national holiday stands in the calendar: to mark, already marked (or inside a break), or blocked by a lesson or test. */
export type HolidayStatus = "livre" | "marcado" | "ocupado";

const NATIONAL_ONLY = "Os feriados nacionais são da universidade inteira: marca-os quem trabalha sem âmbito de faculdade ou curso.";

/** The academic years not yet over, the current one first chosen; `yearId` picks another. */
async function yearsAhead(db: Pick<DB, "select">, tenantId: string, today: string) {
  return db
    .select({
      id: s.academicYears.id,
      label: s.academicYears.label,
      startsOn: s.academicYears.startsOn,
      endsOn: s.academicYears.endsOn,
      isCurrent: s.academicYears.isCurrent,
    })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, tenantId), or(gte(s.academicYears.endsOn, today), eq(s.academicYears.isCurrent, true))))
    .orderBy(asc(s.academicYears.startsOn));
}

/** Each national holiday and ponte of a year, with what the calendar already says about it. */
async function holidaysOf(db: Pick<DB, "select">, tenantId: string, year: { startsOn: string; endsOn: string }, today: string) {
  const days = nationalHolidaysBetween(year.startsOn, year.endsOn);
  const marked = (await breaksBetween(db, tenantId, year.startsOn, year.endsOn)).filter((b) => b.facultyId === null);
  const busy = await busyDays(db, tenantId, year.startsOn, year.endsOn, null);
  return days.map((h) => {
    const within = marked.find((b) => b.startsOn === h.date && b.endsOn === h.date) ?? marked.find((b) => b.startsOn <= h.date && h.date <= b.endsOn);
    const clash = busy.find((x) => x.date === h.date);
    const status: HolidayStatus = within ? "marcado" : clash ? "ocupado" : "livre";
    const note = within
      ? within.startsOn === within.endsOn
        ? within.label === h.label
          ? "Já marcado."
          : `Já marcado como ${within.label}.`
        : `Já sem aulas: ${within.label}.`
      : clash
        ? clash.date < today
          ? `Houve ${clash.what === "aula" ? "aula registada" : "prova"} de ${clash.discipline} (turma ${clash.classCode}).`
          : clash.what === "aula"
            ? `Aula registada de ${clash.discipline} (turma ${clash.classCode}): corrija as presenças primeiro.`
            : `Prova de ${clash.discipline} (turma ${clash.classCode}): mude-a primeiro em Horários.`
        : null;
    return { ...h, past: h.date < today, status, note };
  });
}

/**
 * The national holidays and pontes of an academic year not yet over (the
 * current one unless `yearId` says another), for the Secretaria to review
 * and mark at once. Staff with an âmbito see them but can't mark them.
 */
export async function getHolidayProposals(viewer: Viewer, yearId: string | null = null, today = todayInLuanda()) {
  assertMayManage(viewer);
  const db = await getDb();
  const years = await yearsAhead(db, viewer.tenantId, today);
  const year = years.find((y) => y.id === yearId) ?? years.find((y) => y.isCurrent) ?? years[0] ?? null;
  const scoped = (await viewerFaculty(db, viewer)) !== undefined;
  return {
    today,
    years: years.map(({ id, label }) => ({ id, label })),
    year: year && { id: year.id, label: year.label },
    mayMark: !scoped,
    days: year ? await holidaysOf(db, viewer.tenantId, year, today) : [],
  };
}

export type HolidayProposals = Awaited<ReturnType<typeof getHolidayProposals>>;

/**
 * Mark the chosen national holidays of an academic year as days without
 * lessons for the whole university. Only days the portal works out for that
 * year are taken (with its names), those already without lessons are left
 * as they are, and one with a lesson recorded or a test refuses the lot,
 * naming each, so nothing is marked halfway.
 */
export async function addNationalHolidays(viewer: Viewer, yearId: string, dates: readonly string[], today = todayInLuanda()) {
  assertMayManage(viewer);
  const db = await getDb();
  if ((await viewerFaculty(db, viewer)) !== undefined) throw new CalendarError(NATIONAL_ONLY);
  if (!UUID.test(yearId)) throw new CalendarError("Ano lectivo não encontrado.");
  const years = await yearsAhead(db, viewer.tenantId, today);
  const year = years.find((y) => y.id === yearId);
  if (!year) throw new CalendarError("Escolha um ano lectivo que ainda não terminou.");
  const wanted = new Set(dates);
  if (!wanted.size) throw new CalendarError("Escolha pelo menos um feriado.");
  const known = nationalHolidaysBetween(year.startsOn, year.endsOn);
  if ([...wanted].some((d) => !known.some((h) => h.date === d))) throw new CalendarError("Escolha os feriados da lista.");

  return db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    const days = (await holidaysOf(tx, viewer.tenantId, year, today)).filter((h) => wanted.has(h.date));
    const blocked = days.filter((h) => h.status === "ocupado");
    if (blocked.length) {
      throw new CalendarError(`Nada foi marcado. ${blocked.map((h) => `${formatDate(h.date)} (${h.label}): ${h.note}`).join(" ")}`);
    }
    const add = days.filter((h) => h.status === "livre");
    for (const h of add) {
      const [row] = await tx
        .insert(s.teachingBreaks)
        .values({
          tenantId: viewer.tenantId,
          startsOn: h.date,
          endsOn: h.date,
          label: h.label,
          kind: "feriado",
          facultyId: null,
          createdBy: viewer.userId,
        })
        .returning({ id: s.teachingBreaks.id });
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "horario.dia_sem_aulas",
          summary: `Marcou ${formatDate(h.date)} sem aulas (feriado nacional${h.bridge ? ", ponte" : ""}: ${h.label}) em ${year.label}`,
          entityType: "calendario",
          entityId: row.id,
        },
        tx,
      );
    }
    return { added: add.length, alreadyMarked: days.length - add.length };
  });
}

/* ───────────────────────── Cancelled lessons ───────────────────────── */

/** A weekly lesson the viewer may cancel: their own as its docente, or one in the Secretaria's âmbito. */
async function slotFor(db: DB, viewer: Viewer, slotId: string) {
  if (!UUID.test(slotId))
    throw new CalendarError("Corrija os campos assinalados.", {
      slotId: "Escolha a aula da lista.",
    });
  const [row] = await db
    .select({
      id: s.scheduleEntries.id,
      weekday: s.scheduleEntries.weekday,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      kind: s.scheduleEntries.kind,
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      courseId: s.disciplines.courseId,
      facultyId: s.departments.facultyId,
      semesterStart: s.semesters.startsOn,
      semesterEnd: s.semesters.endsOn,
      lecturerUserId: s.lecturers.userId,
    })
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .where(and(eq(s.scheduleEntries.id, slotId), eq(s.scheduleEntries.tenantId, viewer.tenantId)));
  if (!row) throw new CalendarError("Aula não encontrada.");
  const own = viewer.role === "lecturer" && row.lecturerUserId === viewer.userId;
  if (!own && !(can(viewer, "horarios.gerir") && (await isCourseInScope(viewer, row.courseId, db)))) {
    throw new CalendarError("Só o docente da disciplina ou a Secretaria cancelam esta aula.");
  }
  return {
    ...row,
    startsAt: hhmm(row.startsAt),
    endsAt: hhmm(row.endsAt),
    own,
  };
}

type Slot = Awaited<ReturnType<typeof slotFor>>;

async function enrolledUserIds(db: Pick<DB, "select">, offeringId: string) {
  const rows = await db
    .select({ userId: s.students.userId })
    .from(s.offeringEnrollments)
    .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
    .where(eq(s.offeringEnrollments.offeringId, offeringId));
  return rows.map((r) => r.userId);
}

/**
 * Cancel one lesson, inside the caller's transaction. Checks the date against
 * the lesson, its semester, the calendar and the roll calls; tells the
 * students (and the docente, when it isn't them) of a lesson still to come.
 */
async function cancelOne(tx: Pick<DB, "select" | "insert">, viewer: Viewer, slot: Slot, date: string, reason: string, today: string) {
  const fail = (date: string) => new CalendarError("Corrija os campos assinalados.", { date });
  if (weekdayOfDate(date) !== slot.weekday) {
    throw fail(`${formatDate(date)} é ${WEEKDAYS[weekdayOfDate(date)]?.toLowerCase() || "domingo"}; esta aula é à ${WEEKDAYS[slot.weekday].toLowerCase()}.`);
  }
  if (date < slot.semesterStart || date > slot.semesterEnd)
    throw fail(`Fora do semestre (${formatDate(slot.semesterStart)} a ${formatDate(slot.semesterEnd)}).`);
  if (date < addDays(today, -CANCEL_BACK_DAYS)) throw fail(`Só aulas de hoje em diante ou das últimas duas semanas.`);
  const closed = breakOn(await breaksBetween(tx, viewer.tenantId, date, date), slot.facultyId, date);
  if (closed) throw fail(`${formatDate(date)} já não tem aulas: ${closed.label}.`);

  const [rollCall] = await tx
    .select({
      status: s.attendanceSessions.status,
      startsAt: s.attendanceSessions.startsAt,
    })
    .from(s.attendanceSessions)
    .where(
      and(
        eq(s.attendanceSessions.offeringId, slot.offeringId),
        eq(s.attendanceSessions.sessionDate, date),
        or(
          eq(s.attendanceSessions.scheduleEntryId, slot.id),
          and(gte(s.attendanceSessions.startsAt, slot.startsAt), sql`${s.attendanceSessions.startsAt} < ${slot.endsAt}`),
        ),
      ),
    );
  if (rollCall) {
    throw new CalendarError(
      rollCall.status === "submetida"
        ? `A aula de ${formatDate(date)} já foi dada e tem presenças submetidas.`
        : `Já há uma folha de presenças por submeter para a aula de ${formatDate(date)}. Se não houve aula, apague o rascunho primeiro.`,
    );
  }

  try {
    await tx.insert(s.lessonCancellations).values({
      tenantId: viewer.tenantId,
      offeringId: slot.offeringId,
      scheduleEntryId: slot.id,
      onDate: date,
      reason,
      cancelledBy: viewer.userId,
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CalendarError(`A aula de ${formatDate(date)} já está cancelada.`);
    throw e;
  }

  if (date >= today) {
    const what = `${slot.discipline} (${LESSON_KIND_LABEL[slot.kind].toLowerCase()}, turma ${slot.classCode})`;
    const notices = (await enrolledUserIds(tx, slot.offeringId)).map((userId) => ({
      tenantId: viewer.tenantId,
      userId,
      kind: "academico" as const,
      title: `Aula cancelada: ${slot.discipline}`,
      body: `Não há aula de ${what} ${lessonWhen(date, slot.startsAt, slot.endsAt)}. Motivo: ${reason}`,
      href: "/estudante/horario",
    }));
    if (!slot.own && slot.lecturerUserId) {
      notices.push({
        tenantId: viewer.tenantId,
        userId: slot.lecturerUserId,
        kind: "academico",
        title: `A Secretaria cancelou uma aula sua: ${slot.discipline}`,
        body: `A aula de ${what} ${lessonWhen(date, slot.startsAt, slot.endsAt)} foi cancelada. Motivo: ${reason}. Os estudantes foram avisados.`,
        href: "/docente/horario",
      });
    }
    if (notices.length) await tx.insert(s.notifications).values(notices);
  }
  await recordAudit(
    {
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: "horario.aula_cancelada",
      summary: `Cancelou a aula de ${slot.discipline} (turma ${slot.classCode}) de ${lessonWhen(date, slot.startsAt, slot.endsAt)}: ${reason}`,
      entityType: "disciplina",
      entityId: slot.offeringId,
    },
    tx,
  );
}

/** Cancel one weekly lesson on one date. */
export async function cancelLesson(viewer: Viewer, input: CancellationInput, today = todayInLuanda()) {
  const parsed = parseCancellation(input);
  if ("errors" in parsed) throw new CalendarError("Corrija os campos assinalados.", parsed.errors);
  const { slotId, date, reason } = parsed.value;
  const db = await getDb();
  const slot = await slotFor(db, viewer, slotId);
  await db.transaction((tx) => cancelOne(tx, viewer, slot, date, reason, today));
}

/**
 * A docente away for a day (`addUnavailability` with one date): cancel their
 * lessons that fall in that time, and tell the students. Lessons already
 * cancelled or with a roll call are left as they are. Returns how many.
 */
export async function cancelLecturerLessonsOn(
  viewer: Viewer,
  lecturerId: string | null,
  date: string,
  startsAt: string,
  endsAt: string,
  reason: string,
  today = todayInLuanda(),
) {
  const db = await getDb();
  const lecturer = await lecturerFor(db, viewer, lecturerId);
  const slots = await db
    .select({
      id: s.scheduleEntries.id,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
    })
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(
      and(
        eq(s.scheduleEntries.tenantId, viewer.tenantId),
        eq(s.offerings.lecturerId, lecturer.id),
        eq(s.scheduleEntries.weekday, weekdayOfDate(date)),
        lte(s.semesters.startsOn, date),
        gte(s.semesters.endsOn, date),
      ),
    );
  let n = 0;
  for (const x of slots.filter((x) => overlaps(startsAt, endsAt, hhmm(x.startsAt), hhmm(x.endsAt)))) {
    const slot = await slotFor(db, viewer, x.id);
    try {
      await db.transaction((tx) => cancelOne(tx, viewer, slot, date, reason, today));
      n++;
    } catch (e) {
      if (!(e instanceof CalendarError)) throw e;
    }
  }
  return n;
}

/** Undo a cancellation from today on: the lesson happens after all. */
export async function restoreLesson(viewer: Viewer, cancellationId: string, today = todayInLuanda()) {
  if (!UUID.test(cancellationId)) throw new CalendarError("Cancelamento não encontrado.");
  const db = await getDb();
  const [c] = await db
    .select()
    .from(s.lessonCancellations)
    .where(and(eq(s.lessonCancellations.id, cancellationId), eq(s.lessonCancellations.tenantId, viewer.tenantId)));
  if (!c) throw new CalendarError("Cancelamento não encontrado.");
  const slot = await slotFor(db, viewer, c.scheduleEntryId);
  if (c.onDate < today) throw new CalendarError("Essa aula já passou: o cancelamento fica.");
  await db.transaction(async (tx) => {
    await tx.delete(s.lessonCancellations).where(eq(s.lessonCancellations.id, c.id));
    const what = `${slot.discipline} (${LESSON_KIND_LABEL[slot.kind].toLowerCase()}, turma ${slot.classCode})`;
    const notices = (await enrolledUserIds(tx, slot.offeringId)).map((userId) => ({
      tenantId: viewer.tenantId,
      userId,
      kind: "academico" as const,
      title: `Afinal há aula: ${slot.discipline}`,
      body: `A aula de ${what} ${lessonWhen(c.onDate, slot.startsAt, slot.endsAt)} já não está cancelada: realiza-se como no horário.`,
      href: "/estudante/horario",
    }));
    if (!slot.own && slot.lecturerUserId) {
      notices.push({
        tenantId: viewer.tenantId,
        userId: slot.lecturerUserId,
        kind: "academico",
        title: `Afinal há aula: ${slot.discipline}`,
        body: `A Secretaria retirou o cancelamento da aula de ${what} ${lessonWhen(c.onDate, slot.startsAt, slot.endsAt)}. Os estudantes foram avisados.`,
        href: "/docente/horario",
      });
    }
    if (notices.length) await tx.insert(s.notifications).values(notices);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "horario.aula_reposta",
        summary: `Retirou o cancelamento da aula de ${slot.discipline} (turma ${slot.classCode}) de ${lessonWhen(c.onDate, slot.startsAt, slot.endsAt)}`,
        entityType: "disciplina",
        entityId: slot.offeringId,
      },
      tx,
    );
  });
}

/* ───────────────────────── Reading ───────────────────────── */

const slotColumns = {
  id: s.scheduleEntries.id,
  weekday: s.scheduleEntries.weekday,
  startsAt: s.scheduleEntries.startsAt,
  endsAt: s.scheduleEntries.endsAt,
  kind: s.scheduleEntries.kind,
  offeringId: s.offerings.id,
  discipline: s.disciplines.name,
  classCode: s.classGroups.code,
  facultyId: s.departments.facultyId,
};

/** "EI2-M1 · Bases de Dados I · segunda, 08:00–09:30": a lesson as offered in the cancel form. */
export const slotLabel = (
  x: {
    classCode: string;
    discipline: string;
    weekday: number;
    startsAt: string;
    endsAt: string;
  },
  withClass = true,
) => `${withClass ? `${x.classCode} · ` : ""}${x.discipline} · ${WEEKDAYS[x.weekday].toLowerCase()}, ${hhmm(x.startsAt)}–${hhmm(x.endsAt)}`;

/** Cancelled lessons with what the screens show, newest date last. */
async function cancellationDetails(db: Pick<DB, "select">, tenantId: string, where: ReturnType<typeof and>) {
  const rows = await db
    .select({
      id: s.lessonCancellations.id,
      slotId: s.lessonCancellations.scheduleEntryId,
      offeringId: s.lessonCancellations.offeringId,
      onDate: s.lessonCancellations.onDate,
      reason: s.lessonCancellations.reason,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      kind: s.scheduleEntries.kind,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      courseId: s.disciplines.courseId,
      by: s.users.fullName,
      byLecturer: sql<boolean>`${s.lessonCancellations.cancelledBy} is not distinct from ${s.lecturers.userId}`,
    })
    .from(s.lessonCancellations)
    .innerJoin(s.scheduleEntries, eq(s.scheduleEntries.id, s.lessonCancellations.scheduleEntryId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.lessonCancellations.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lessonCancellations.cancelledBy))
    .where(and(eq(s.lessonCancellations.tenantId, tenantId), where))
    .orderBy(asc(s.lessonCancellations.onDate), asc(s.scheduleEntries.startsAt));
  return rows.map((r) => ({
    ...r,
    startsAt: hhmm(r.startsAt),
    endsAt: hhmm(r.endsAt),
  }));
}

/**
 * The Secretaria's calendar: days without lessons of the current academic
 * year on (with whether the viewer may remove each), the lessons cancelled
 * from today on within its âmbito, and the current semester's lessons it may
 * cancel.
 */
export async function getCalendar(viewer: Viewer, today = todayInLuanda()) {
  assertMayManage(viewer);
  const db = await getDb();
  const mine = await viewerFaculty(db, viewer);
  const [year] = await db
    .select({
      startsOn: s.academicYears.startsOn,
      label: s.academicYears.label,
    })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, viewer.tenantId), eq(s.academicYears.isCurrent, true)));
  const from = year?.startsOn ?? today;
  const breaks = await db
    .select({
      id: s.teachingBreaks.id,
      startsOn: s.teachingBreaks.startsOn,
      endsOn: s.teachingBreaks.endsOn,
      label: s.teachingBreaks.label,
      kind: s.teachingBreaks.kind,
      facultyId: s.teachingBreaks.facultyId,
      faculty: s.faculties.name,
    })
    .from(s.teachingBreaks)
    .leftJoin(s.faculties, eq(s.faculties.id, s.teachingBreaks.facultyId))
    .where(
      and(
        eq(s.teachingBreaks.tenantId, viewer.tenantId),
        gte(s.teachingBreaks.endsOn, from),
        mine === undefined ? undefined : or(isNull(s.teachingBreaks.facultyId), mine ? eq(s.teachingBreaks.facultyId, mine) : undefined),
      ),
    )
    .orderBy(asc(s.teachingBreaks.startsOn));
  const faculties = await db
    .select({ id: s.faculties.id, name: s.faculties.name })
    .from(s.faculties)
    .where(and(eq(s.faculties.tenantId, viewer.tenantId), mine === undefined ? undefined : mine ? eq(s.faculties.id, mine) : sql`false`))
    .orderBy(asc(s.faculties.name));

  const cancelled = await cancellationDetails(
    db,
    viewer.tenantId,
    and(gte(s.lessonCancellations.onDate, today), courseInScope(viewer, s.disciplines.courseId)),
  );
  const slots = await db
    .select(slotColumns)
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(and(eq(s.scheduleEntries.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true), courseInScope(viewer, s.disciplines.courseId)))
    .orderBy(asc(s.classGroups.code), asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt));

  return {
    today,
    academicYear: year?.label ?? null,
    scoped: mine !== undefined,
    breaks: breaks.map((b) => ({
      ...b,
      days: daysBetween(b.startsOn, b.endsOn),
      past: b.endsOn < today,
      mayEdit: mayEditBreak(mine, b.facultyId),
    })),
    faculties,
    cancelled,
    slots: slots.map((x) => ({
      id: x.id,
      classCode: x.classCode,
      label: slotLabel(x, false),
      weekday: x.weekday,
    })),
  };
}

/**
 * A docente's lessons this semester (to cancel one), their cancellations from
 * two weeks back on, and the days without lessons ahead that touch them.
 */
export async function getMyLessonCalendar(viewer: Viewer, today = todayInLuanda()) {
  if (viewer.role !== "lecturer") throw new CalendarError("Só para docentes.");
  const db = await getDb();
  const slots = await db
    .select(slotColumns)
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(and(eq(s.scheduleEntries.tenantId, viewer.tenantId), eq(s.lecturers.userId, viewer.userId), eq(s.semesters.isCurrent, true)))
    .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt));
  const offeringIds = [...new Set(slots.map((x) => x.offeringId))];
  const cancelled = offeringIds.length
    ? await cancellationDetails(
        db,
        viewer.tenantId,
        and(inArray(s.lessonCancellations.offeringId, offeringIds), gte(s.lessonCancellations.onDate, addDays(today, -CANCEL_BACK_DAYS))),
      )
    : [];
  const faculties = new Set(slots.map((x) => x.facultyId));
  const breaks = (await breaksBetween(db, viewer.tenantId, today, addDays(today, AHEAD_DAYS))).filter(
    (b) => b.facultyId === null || faculties.has(b.facultyId),
  );
  return {
    today,
    slots: slots.map((x) => ({
      id: x.id,
      weekday: x.weekday,
      label: slotLabel(x),
      facultyId: x.facultyId,
    })),
    cancelled,
    breaks,
  };
}

/** A student's calendar changes ahead: days without lessons and cancelled lessons of their disciplinas this semester. */
export async function getStudentCalendar(viewer: Viewer, studentId: string, semesterId: string, today = todayInLuanda()) {
  const db = await getDb();
  const offerings = await db
    .select({ offeringId: s.offerings.id, facultyId: s.departments.facultyId })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(and(eq(s.offeringEnrollments.tenantId, viewer.tenantId), eq(s.offeringEnrollments.studentId, studentId), eq(s.offerings.semesterId, semesterId)));
  const ids = offerings.map((o) => o.offeringId);
  const faculties = new Set(offerings.map((o) => o.facultyId));
  const until = addDays(today, AHEAD_DAYS);
  const breaks = (await breaksBetween(db, viewer.tenantId, today, until)).filter((b) => b.facultyId === null || faculties.has(b.facultyId));
  const cancelled = ids.length
    ? await cancellationDetails(
        db,
        viewer.tenantId,
        and(inArray(s.lessonCancellations.offeringId, ids), gte(s.lessonCancellations.onDate, today), lte(s.lessonCancellations.onDate, until)),
      )
    : [];
  return {
    today,
    breaks,
    cancelled,
    facultyOf: new Map(offerings.map((o) => [o.offeringId, o.facultyId])),
  };
}

export type CalendarData = Awaited<ReturnType<typeof getCalendar>>;
