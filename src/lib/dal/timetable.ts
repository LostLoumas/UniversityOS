import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { hhmm } from "@/lib/attendance";
import { EPOCH_LABEL, formatDate, WEEKDAYS } from "@/lib/locale";
import { can } from "@/lib/permissions";
import {
  addMinutes,
  EXAM_KIND_LABEL,
  LESSON_KIND_LABEL,
  luandaInstant,
  luandaParts,
  overlaps,
  parseExam,
  parseSlot,
  sameRoom,
  type ExamInput,
  type SlotInput,
} from "@/lib/timetable";
import { courseInScope, isCourseInScope } from "./scope";

/**
 * Timetables (horários) and the exam calendar (calendário de provas)
 *
 * - The Secretaria (`horarios.gerir`, within its âmbito) keeps each turma's
 *   weekly lessons and the dates of its frequências and exames.
 * - A lesson can't overlap another of the same turma, the same room or the
 *   same docente in the same semester; a test or exam can't overlap another
 *   of the same turma or in the same room. Checks and writes run under one
 *   lock per university, so two people saving at once can't both pass.
 * - Students and the docente are told when a test or exam is set, moved or
 *   cancelled. Every change goes to the activity log.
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

function assertMayManage(viewer: Viewer) {
  if (!can(viewer, "horarios.gerir")) throw new TimetableError("Sem permissão para gerir horários e provas.");
}

/** One university-wide lock for the length of the transaction. */
async function lockTimetable(tx: Pick<DB, "execute">, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`horarios:${tenantId}`}))`);
}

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

/** Turmas with disciplines open in the semester, in the viewer's âmbito, with how much of their timetable is set. */
export async function listTimetableGroups(viewer: Viewer, semesterId: string) {
  assertMayManage(viewer);
  if (!UUID.test(semesterId)) return [];
  const db = await getDb();
  return db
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
    })
    .from(s.offerings)
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .leftJoin(s.scheduleEntries, eq(s.scheduleEntries.offeringId, s.offerings.id))
    .where(and(eq(s.offerings.tenantId, viewer.tenantId), eq(s.offerings.semesterId, semesterId), courseInScope(viewer, s.classGroups.courseId)))
    .groupBy(s.classGroups.id, s.courses.name)
    .orderBy(asc(s.courses.name), asc(s.classGroups.yearOfStudy), asc(s.classGroups.code));
}

/** One turma's semester: its disciplines, weekly lessons and tests/exams. */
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

  const offerings = await db
    .select({ id: s.offerings.id, discipline: s.disciplines.name, code: s.disciplines.code, lecturer: s.users.fullName })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(and(eq(s.offerings.classGroupId, classGroupId), eq(s.offerings.semesterId, semesterId)))
    .orderBy(asc(s.disciplines.name));
  const ids = offerings.map((o) => o.id);
  if (!ids.length) return { group, offerings, slots: [], exams: [] };

  const slots = await db
    .select({
      id: s.scheduleEntries.id,
      offeringId: s.scheduleEntries.offeringId,
      weekday: s.scheduleEntries.weekday,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      room: s.scheduleEntries.room,
      kind: s.scheduleEntries.kind,
      lessons: sql<number>`(select count(*) from attendance_sessions a where a.schedule_entry_id = "schedule_entries"."id")::int`,
    })
    .from(s.scheduleEntries)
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
      room: s.examSessions.room,
    })
    .from(s.examSessions)
    .where(inArray(s.examSessions.offeringId, ids))
    .orderBy(asc(s.examSessions.startsAt));

  const name = new Map(offerings.map((o) => [o.id, o]));
  return {
    group,
    offerings,
    slots: slots.map((x) => ({ ...x, startsAt: hhmm(x.startsAt), endsAt: hhmm(x.endsAt), discipline: name.get(x.offeringId)!.discipline, lecturer: name.get(x.offeringId)!.lecturer })),
    exams: exams.map((x) => ({ ...x, ...luandaParts(x.startsAt), discipline: name.get(x.offeringId)!.discipline })),
  };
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
      discipline: s.disciplines.name,
    })
    .from(s.offerings)
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .where(and(eq(s.offerings.id, offeringId), eq(s.offerings.tenantId, viewer.tenantId)));
  if (!off) throw new TimetableError("Disciplina não encontrada.");
  if (!(await isCourseInScope(viewer, off.courseId, db))) throw new TimetableError("Esta turma está fora do seu âmbito.");
  return off;
}

type Offering = Awaited<ReturnType<typeof loadOffering>>;

/* ───────────────────────── Weekly lessons ───────────────────────── */

/** The first clash of a weekly lesson with the turma's, the room's or the docente's other lessons that semester. */
async function slotClash(db: Pick<DB, "select">, tenantId: string, off: Offering, slot: { weekday: number; startsAt: string; endsAt: string; room: string | null }, exceptId: string | null) {
  const others = await db
    .select({
      id: s.scheduleEntries.id,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      room: s.scheduleEntries.room,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      lecturerId: s.offerings.lecturerId,
      discipline: s.disciplines.name,
    })
    .from(s.scheduleEntries)
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .where(
      and(
        eq(s.scheduleEntries.tenantId, tenantId),
        eq(s.offerings.semesterId, off.semesterId),
        eq(s.scheduleEntries.weekday, slot.weekday),
        exceptId ? ne(s.scheduleEntries.id, exceptId) : undefined,
      ),
    );
  const when = (o: { startsAt: string; endsAt: string }) => `${WEEKDAYS[slot.weekday].toLowerCase()} das ${hhmm(o.startsAt)} às ${hhmm(o.endsAt)}`;
  for (const o of others) {
    if (!overlaps(slot.startsAt, slot.endsAt, hhmm(o.startsAt), hhmm(o.endsAt))) continue;
    if (o.classGroupId === off.classGroupId) return `A turma ${o.classCode} já tem ${o.discipline} ${when(o)}.`;
    if (sameRoom(o.room, slot.room)) return `A sala ${o.room} está ocupada ${when(o)}, com ${o.discipline} (turma ${o.classCode}).`;
    if (off.lecturerId && o.lecturerId === off.lecturerId) return `O docente já dá ${o.discipline} (turma ${o.classCode}) ${when(o)}.`;
  }
  return null;
}

const slotText = (x: { weekday: number; startsAt: string; endsAt: string; room: string | null }) =>
  `${WEEKDAYS[x.weekday].toLowerCase()} das ${x.startsAt} às ${x.endsAt}${x.room ? `, ${x.room}` : ""}`;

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
          ? `Mudou a aula de ${off.discipline} (turma ${off.classCode}) de ${slotText({ ...before, startsAt: hhmm(before.startsAt), endsAt: hhmm(before.endsAt) })} para ${slotText(slot)}`
          : `Marcou aula ${LESSON_KIND_LABEL[slot.kind].toLowerCase()} de ${off.discipline} (turma ${off.classCode}): ${slotText(slot)}`,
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
  await db.transaction(async (tx) => {
    await tx.delete(s.scheduleEntries).where(eq(s.scheduleEntries.id, slotId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "horario.removido",
        summary: `Retirou do horário a aula de ${off.discipline} (turma ${off.classCode}): ${slotText({ ...slot, startsAt: hhmm(slot.startsAt), endsAt: hhmm(slot.endsAt) })}`,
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
async function examClash(db: Pick<DB, "select">, tenantId: string, off: Offering, startsAt: Date, minutes: number, room: string | null, exceptId: string | null) {
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const sameDay = await db
    .select({
      startsAt: s.examSessions.startsAt,
      durationMinutes: s.examSessions.durationMinutes,
      room: s.examSessions.room,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      discipline: s.disciplines.name,
    })
    .from(s.examSessions)
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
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
    if (sameRoom(o.room, room)) return `A sala ${o.room} já está reservada a ${at} para ${o.discipline} (turma ${o.classCode}).`;
  }
  return null;
}

/** Everyone who needs to know about a test or exam: the enrolled students and the docente. */
async function examAudience(db: Pick<DB, "select">, tenantId: string, off: Offering) {
  const students = await db
    .select({ userId: s.students.userId })
    .from(s.offeringEnrollments)
    .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
    .where(and(eq(s.offeringEnrollments.tenantId, tenantId), eq(s.offeringEnrollments.offeringId, off.id)));
  return [...students.map((x) => x.userId), ...(off.lecturerUserId ? [off.lecturerUserId] : [])];
}

/** "Prova de frequência" is feminine, "Exame" masculine. */
const agree = (kind: "frequencia" | "exame", feminine: string) => (kind === "frequencia" ? feminine : feminine.replace(/a$/, "o"));

const examWhen = (date: string, time: string, minutes: number, room: string | null) =>
  `${formatDate(date)}, das ${time} às ${addMinutes(time, minutes)}${room ? `, ${room}` : ""}`;

/** Set a test or exam (examId null) or move one; the students and the docente are told. */
export async function saveExam(viewer: Viewer, examId: string | null, offeringId: string, input: ExamInput) {
  assertMayManage(viewer);
  const parsed = parseExam(input);
  if ("errors" in parsed) throw new TimetableError("Corrija os campos assinalados.", parsed.errors);
  const exam = parsed.exam;
  const db = await getDb();
  const off = await loadOffering(db, viewer, offeringId);
  const startsAt = luandaInstant(exam.date, exam.time);
  const label = `${EXAM_KIND_LABEL[exam.kind]} de ${off.discipline}`;

  await db.transaction(async (tx) => {
    await lockTimetable(tx, viewer.tenantId);
    let before: typeof s.examSessions.$inferSelect | undefined;
    if (examId) {
      if (!UUID.test(examId)) throw new TimetableError("Prova não encontrada.");
      [before] = await tx.select().from(s.examSessions).where(and(eq(s.examSessions.id, examId), eq(s.examSessions.tenantId, viewer.tenantId)));
      if (!before || before.offeringId !== off.id) throw new TimetableError("Prova não encontrada.");
    }
    const clash = await examClash(tx, viewer.tenantId, off, startsAt, exam.durationMinutes, exam.room, examId);
    if (clash) throw new TimetableError(clash);

    const values = { kind: exam.kind, epoch: exam.epoch, startsAt, durationMinutes: exam.durationMinutes, room: exam.room };
    if (before) await tx.update(s.examSessions).set(values).where(eq(s.examSessions.id, before.id));
    else await tx.insert(s.examSessions).values({ ...values, tenantId: viewer.tenantId, offeringId: off.id });

    const now = examWhen(exam.date, exam.time, exam.durationMinutes, exam.room);
    const was = before ? (() => {
      const p = luandaParts(before.startsAt);
      return examWhen(p.date, p.time, before.durationMinutes, before.room);
    })() : null;
    if (was === now && before?.kind === exam.kind && before?.epoch === exam.epoch) return; // nothing changed

    const audience = await examAudience(tx, viewer.tenantId, off);
    if (audience.length) {
      await tx.insert(s.notifications).values(
        audience.map((userId) => ({
          tenantId: viewer.tenantId,
          userId,
          kind: "academico" as const,
          title: before ? `${label}: nova data` : `${label} ${agree(exam.kind, "marcada")}`,
          body: before
            ? `Passou para ${now} (era ${was}). ${EPOCH_LABEL[exam.epoch]}, turma ${off.classCode}.`
            : `${now}. ${EPOCH_LABEL[exam.epoch]}, turma ${off.classCode}.`,
          href: "/estudante/horario",
        })),
      );
    }
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: before ? "prova.alterada" : "prova.marcada",
        summary: before ? `Mudou ${label.toLowerCase()} (turma ${off.classCode}) de ${was} para ${now}` : `Marcou ${label.toLowerCase()} (turma ${off.classCode}): ${now}`,
        entityType: "horario",
        entityId: off.classGroupId,
      },
      tx,
    );
  });
}

export async function deleteExam(viewer: Viewer, examId: string) {
  assertMayManage(viewer);
  if (!UUID.test(examId)) throw new TimetableError("Prova não encontrada.");
  const db = await getDb();
  const [exam] = await db.select().from(s.examSessions).where(and(eq(s.examSessions.id, examId), eq(s.examSessions.tenantId, viewer.tenantId)));
  if (!exam) throw new TimetableError("Prova não encontrada.");
  const off = await loadOffering(db, viewer, exam.offeringId);
  const p = luandaParts(exam.startsAt);
  const when = examWhen(p.date, p.time, exam.durationMinutes, exam.room);
  const label = `${EXAM_KIND_LABEL[exam.kind]} de ${off.discipline}`;
  await db.transaction(async (tx) => {
    await tx.delete(s.examSessions).where(eq(s.examSessions.id, examId));
    // Only a test still to come is news to anyone.
    if (exam.startsAt > new Date()) {
      const audience = await examAudience(tx, viewer.tenantId, off);
      if (audience.length) {
        await tx.insert(s.notifications).values(
          audience.map((userId) => ({
            tenantId: viewer.tenantId,
            userId,
            kind: "academico" as const,
            title: `${label}: ${agree(exam.kind, "desmarcada")}`,
            body: `${exam.kind === "frequencia" ? "A prova" : "O exame"} de ${when} foi ${agree(exam.kind, "desmarcada")}. A nova data será anunciada.`,
            href: "/estudante/horario",
          })),
        );
      }
    }
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "prova.anulada",
        summary: `Desmarcou ${label.toLowerCase()} (turma ${off.classCode}) de ${when}`,
        entityType: "horario",
        entityId: off.classGroupId,
      },
      tx,
    );
  });
  return off.classGroupId;
}
