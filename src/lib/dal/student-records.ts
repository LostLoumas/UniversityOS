import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { isPassing } from "@/lib/grading";
import { can } from "@/lib/permissions";
import { ENROLLMENT_LABEL, formatDate, ordinalYear, REGIME_LABEL, todayInLuanda } from "@/lib/locale";
import {
  canChangeStatus,
  PERSONAL_LABEL,
  validatePersonalData,
  type FieldErrors,
  type PersonalData,
  type Regime,
  type StudentRowInput,
  type StudentStatus,
} from "@/lib/registration";
import { feeInvoices, getCurrentAcademicYear } from "./registration";
import { courseInScope } from "./scope";
import { studentClashes } from "./clashes";
import { notifyOutgrownRooms } from "./timetable";
import { loadPolicy, refreshAlerts } from "./attendance";
import { leftOut, leftOutText, precedenceAlerts, precedenceGaps } from "./precedences";
import { missingText, requiredList } from "@/lib/precedences";

/**
 * The Secretaria's changes to a student after registration: personal data,
 * turma and regime, the matrícula's status, and its renewal each academic
 * year. Every change is logged field by field and the student is told.
 */

export class StudentRecordError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: FieldErrors | Record<string, string>,
  ) {
    super(message);
  }
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

function assertRegistrar(viewer: Viewer) {
  if (!can(viewer, "estudantes.registar")) throw new StudentRecordError("Só a secretaria académica altera a ficha dos estudantes.");
}

/** The student, locked for the change, if inside the viewer's âmbito. */
async function lockStudent(tx: Tx, viewer: Viewer, studentId: string) {
  const [row] = await tx
    .select({ student: s.students, user: s.users, course: s.courses })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)))
    .for("update", { of: s.students });
  if (!row) throw new StudentRecordError("Estudante não encontrado.");
  return row;
}

const GENDER = { M: "Masculino", F: "Feminino" } as const;

function shown(field: keyof PersonalData, value: string | null) {
  if (value === null || value === "") return "—";
  if (field === "birthDate") return formatDate(value);
  if (field === "gender") return GENDER[value as "M" | "F"] ?? value;
  return value;
}

/** What the Secretaria may change on this student's page, and the choices for it. */
export async function getStudentEditContext(viewer: Viewer, studentId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const [st] = await db
    .select({ courseId: s.students.courseId, durationYears: s.courses.durationYears, classGroupId: s.students.classGroupId })
    .from(s.students)
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!st) return null;
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  const classGroups = ay
    ? await db
        .select({ id: s.classGroups.id, code: s.classGroups.code, yearOfStudy: s.classGroups.yearOfStudy, regime: s.classGroups.regime })
        .from(s.classGroups)
        .where(and(eq(s.classGroups.tenantId, viewer.tenantId), eq(s.classGroups.academicYearId, ay.id), eq(s.classGroups.courseId, st.courseId)))
        .orderBy(asc(s.classGroups.yearOfStudy), asc(s.classGroups.code))
    : [];
  const [enrolment] = ay
    ? await db
        .select({ yearOfStudy: s.enrollments.yearOfStudy, status: s.enrollments.status })
        .from(s.enrollments)
        .where(and(eq(s.enrollments.studentId, studentId), eq(s.enrollments.academicYearId, ay.id)))
    : [];
  const [plan] = ay
    ? await db
        .select({ id: s.feePlans.id })
        .from(s.feePlans)
        .where(and(eq(s.feePlans.tenantId, viewer.tenantId), eq(s.feePlans.academicYearId, ay.id), eq(s.feePlans.courseId, st.courseId)))
    : [];
  const history = await db
    .select({ year: s.academicYears.label, yearOfStudy: s.enrollments.yearOfStudy, status: s.enrollments.status })
    .from(s.enrollments)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.enrollments.academicYearId))
    .where(and(eq(s.enrollments.tenantId, viewer.tenantId), eq(s.enrollments.studentId, studentId)))
    .orderBy(asc(s.academicYears.startsOn));
  // What a turma change would carry: the disciplinas of the student's turma already with their marks or attendance.
  const recorded =
    ay && st.classGroupId
      ? await db
          .select({
            discipline: s.disciplines.name,
            lessons: sql<number>`(select count(*)::int from attendance_records ar where ar.offering_id = ${s.offerings.id} and ar.student_id = ${studentId})`,
            graded: sql<boolean>`exists (select 1 from grades g join grade_sheets gs on gs.id = g.grade_sheet_id where gs.offering_id = ${s.offerings.id} and g.student_id = ${studentId})`,
            sheetStatus: sql<string | null>`(select gs.status from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' limit 1)`,
          })
          .from(s.offeringEnrollments)
          .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
          .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
          .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
          .where(
            and(
              eq(s.offeringEnrollments.studentId, studentId),
              eq(s.offerings.classGroupId, st.classGroupId),
              eq(s.semesters.academicYearId, ay.id),
            ),
          )
          .orderBy(asc(s.disciplines.name))
      : [];
  return {
    academicYear: ay ? { id: ay.id, label: ay.label } : null,
    currentEnrolment: enrolment ?? null,
    durationYears: st.durationYears,
    classGroups,
    hasFeePlan: Boolean(plan),
    history,
    /** Disciplinas of the turma with marks or attendance, and whether their pauta is closed (they stay). */
    recorded: recorded.filter((r) => r.lessons > 0 || r.graded).map((r) => ({ discipline: r.discipline, lessons: r.lessons, graded: r.graded, closed: closed(r.sheetStatus) })),
  };
}

/** Correct the student's identification, contact and address. Returns the fields that changed. */
export async function updatePersonalData(viewer: Viewer, studentId: string, raw: StudentRowInput) {
  assertRegistrar(viewer);
  const parsed = validatePersonalData(raw, Number(todayInLuanda().slice(0, 4)));
  if (!parsed.ok) throw new StudentRecordError("Verifique os dados.", parsed.errors);
  const next = parsed.data;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    const [clash] = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(and(eq(s.users.tenantId, viewer.tenantId), eq(s.users.biNumber, next.biNumber), ne(s.users.id, user.id)))
      .limit(1);
    if (clash) throw new StudentRecordError("Verifique os dados.", { bi: "Já há outra pessoa registada com este BI." });

    const before: PersonalData = {
      fullName: user.fullName,
      biNumber: user.biNumber ?? "",
      birthDate: user.birthDate ?? "",
      gender: (user.gender ?? "") as PersonalData["gender"],
      phone: user.phone ?? "",
      personalEmail: user.personalEmail,
      province: user.province ?? "",
      municipality: user.municipality ?? "",
      neighbourhood: user.neighbourhood,
      street: user.street,
    };
    const changes = (Object.keys(PERSONAL_LABEL) as (keyof PersonalData)[])
      .filter((k) => (before[k] ?? "") !== (next[k] ?? ""))
      .map((k) => ({ field: k, label: PERSONAL_LABEL[k], from: shown(k, before[k]), to: shown(k, next[k]) }));
    if (!changes.length) return [];

    await tx
      .update(s.users)
      .set({ ...next, nif: next.biNumber })
      .where(eq(s.users.id, user.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.dados_alterados",
        entityType: "estudante",
        entityId: student.id,
        summary: `Corrigiu os dados de ${next.fullName} (${student.studentNumber}): ${changes.map((c) => `${c.label.toLowerCase()} de "${c.from}" para "${c.to}"`).join("; ")}`,
        metadata: { changes },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: "Os seus dados foram corrigidos",
      body: `A secretaria actualizou: ${changes.map((c) => c.label.toLowerCase()).join(", ")}.`,
      href: "/estudante/perfil",
    });
    return changes.map((c) => c.label);
  });
}

/**
 * The offerings of a turma in an academic year: the disciplina, its semester,
 * its docente's account and where its época normal pauta stands.
 */
async function turmaOfferings(tx: Pick<DB, "select">, tenantId: string, classGroupId: string, academicYearId: string) {
  return tx
    .select({
      id: s.offerings.id,
      disciplineId: s.offerings.disciplineId,
      semesterId: s.offerings.semesterId,
      discipline: s.disciplines.name,
      lecturerUserId: s.lecturers.userId,
      sheetStatus: sql<string | null>`(select gs.status from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' limit 1)`,
    })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .where(and(eq(s.offerings.tenantId, tenantId), eq(s.offerings.classGroupId, classGroupId), eq(s.semesters.academicYearId, academicYearId)));
}

/** The offerings in which a student has grades or attendance marks. */
async function recordsIn(tx: Pick<DB, "select">, studentId: string, offeringIds: string[]) {
  if (!offeringIds.length) return new Set<string>();
  const graded = await tx
    .select({ offeringId: s.gradeSheets.offeringId })
    .from(s.grades)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
    .where(and(eq(s.grades.studentId, studentId), inArray(s.gradeSheets.offeringId, offeringIds)));
  const marked = await tx
    .select({ offeringId: s.attendanceRecords.offeringId })
    .from(s.attendanceRecords)
    .where(and(eq(s.attendanceRecords.studentId, studentId), inArray(s.attendanceRecords.offeringId, offeringIds)));
  return new Set([...graded, ...marked].map((r) => r.offeringId));
}

/** A pauta that is closed to changes: validated or published. */
const closed = (status: string | null) => status === "validada" || status === "publicada";

type Offering = Awaited<ReturnType<typeof turmaOfferings>>[number];

/**
 * What changing turma does to each of the student's disciplinas this year:
 * - `move`: the grades and attendance recorded in the old turma go to the
 *   same disciplina of the new turma (the pauta still being entered in both);
 * - `switch`: nothing recorded yet, so the student just changes offering;
 * - `stay`: the old turma's pauta is validated or published (the disciplina is
 *   done there), or the new turma's is and nothing would carry: the student
 *   keeps the old turma's disciplina;
 * - `leave`: nothing recorded and the new turma doesn't have it;
 * - `join`: a disciplina of the new turma the student didn't have;
 * - `blocked`: something recorded that can't go, with why.
 * Disciplinas owed taken with other turmas are not touched.
 */
export type TurmaChangeStep =
  | { kind: "move"; from: Offering; to: Offering; lessons: number; grades: number; admission: boolean }
  | { kind: "switch"; from: Offering; to: Offering }
  | { kind: "stay"; from: Offering; why: string }
  | { kind: "leave"; from: Offering }
  | { kind: "join"; to: Offering }
  | { kind: "blocked"; discipline: string; why: string };

export async function turmaChangePlan(
  tx: Pick<DB, "select">,
  tenantId: string,
  studentId: string,
  from: { id: string; code: string } | null,
  to: { id: string; code: string } | null,
  academicYearId: string,
): Promise<TurmaChangeStep[]> {
  const old = from ? await turmaOfferings(tx, tenantId, from.id, academicYearId) : [];
  const target = to ? await turmaOfferings(tx, tenantId, to.id, academicYearId) : [];
  const enrolledRows = old.length
    ? await tx
        .select({ offeringId: s.offeringEnrollments.offeringId })
        .from(s.offeringEnrollments)
        .where(and(eq(s.offeringEnrollments.studentId, studentId), inArray(s.offeringEnrollments.offeringId, old.map((o) => o.id))))
    : [];
  const enrolled = new Set(enrolledRows.map((r) => r.offeringId));
  const mine = old.filter((o) => enrolled.has(o.id));
  const ids = mine.map((o) => o.id);
  const lessons = new Map<string, number>();
  const graded = new Map<string, number>();
  const admitted = new Set<string>();
  if (ids.length) {
    for (const r of await tx
      .select({ offeringId: s.attendanceRecords.offeringId, n: sql<number>`count(*)::int` })
      .from(s.attendanceRecords)
      .where(and(eq(s.attendanceRecords.studentId, studentId), inArray(s.attendanceRecords.offeringId, ids)))
      .groupBy(s.attendanceRecords.offeringId))
      lessons.set(r.offeringId, r.n);
    for (const r of await tx
      .select({ offeringId: s.gradeSheets.offeringId, n: sql<number>`count(*)::int` })
      .from(s.grades)
      .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
      .where(and(eq(s.grades.studentId, studentId), inArray(s.gradeSheets.offeringId, ids)))
      .groupBy(s.gradeSheets.offeringId))
      graded.set(r.offeringId, r.n);
    for (const r of await tx
      .select({ offeringId: s.examAdmissions.offeringId })
      .from(s.examAdmissions)
      .where(and(eq(s.examAdmissions.studentId, studentId), inArray(s.examAdmissions.offeringId, ids), isNull(s.examAdmissions.revokedAt))))
      admitted.add(r.offeringId);
  }

  const steps: TurmaChangeStep[] = [];
  const matched = new Set<string>();
  for (const o of mine) {
    const counterpart = target.find((x) => x.disciplineId === o.disciplineId && x.semesterId === o.semesterId);
    if (counterpart) matched.add(counterpart.id);
    const busy = (lessons.get(o.id) ?? 0) > 0 || (graded.get(o.id) ?? 0) > 0;
    if (closed(o.sheetStatus)) {
      steps.push({ kind: "stay", from: o, why: `a pauta da turma ${from!.code} já foi ${o.sheetStatus === "publicada" ? "publicada" : "validada"}` });
    } else if (!busy) {
      if (!counterpart) steps.push({ kind: "leave", from: o });
      else if (closed(counterpart.sheetStatus)) steps.push({ kind: "stay", from: o, why: `a pauta da turma ${to!.code} já foi validada` });
      else steps.push({ kind: "switch", from: o, to: counterpart });
    } else if (o.sheetStatus === "submetida") {
      steps.push({ kind: "blocked", discipline: o.discipline, why: `a pauta da turma ${from!.code} está submetida para validação: valide-a ou devolva-a ao docente primeiro` });
    } else if (!to) {
      steps.push({ kind: "blocked", discipline: o.discipline, why: "tem notas ou presenças, que precisam de uma turma para onde ir" });
    } else if (!counterpart) {
      steps.push({ kind: "blocked", discipline: o.discipline, why: `a turma ${to.code} não tem esta disciplina neste semestre` });
    } else if (counterpart.sheetStatus === "submetida" || closed(counterpart.sheetStatus)) {
      steps.push({ kind: "blocked", discipline: o.discipline, why: `a pauta da turma ${to.code} já foi ${counterpart.sheetStatus}` });
    } else {
      steps.push({ kind: "move", from: o, to: counterpart, lessons: lessons.get(o.id) ?? 0, grades: graded.get(o.id) ?? 0, admission: admitted.has(o.id) });
    }
  }
  for (const x of target) if (!matched.has(x.id) && !closed(x.sheetStatus)) steps.push({ kind: "join", to: x });
  return steps;
}

/** Carry one disciplina's grades, attendance and exam admission from the old turma's offering to the new one's. */
async function carryRecords(tx: Tx, viewer: Viewer, studentId: string, step: Extract<TurmaChangeStep, { kind: "move" }>, codes: { from: string; to: string }, reason: string) {
  // Attendance: each mark stays on the lesson it was taken in, and now counts for the new turma's disciplina.
  await tx
    .update(s.attendanceRecords)
    .set({ offeringId: step.to.id })
    .where(and(eq(s.attendanceRecords.studentId, studentId), eq(s.attendanceRecords.offeringId, step.from.id)));
  // Grades: the student's line moves to the new turma's pauta of the same época, created if the docente hasn't started one.
  const lines = await tx
    .select({ id: s.grades.id, epoch: s.gradeSheets.epoch, sheetId: s.gradeSheets.id })
    .from(s.grades)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
    .where(and(eq(s.grades.studentId, studentId), eq(s.gradeSheets.offeringId, step.from.id)));
  for (const line of lines) {
    let [sheet] = await tx
      .select({ id: s.gradeSheets.id, status: s.gradeSheets.status })
      .from(s.gradeSheets)
      .where(and(eq(s.gradeSheets.offeringId, step.to.id), eq(s.gradeSheets.epoch, line.epoch)));
    if (!sheet) {
      [sheet] = await tx
        .insert(s.gradeSheets)
        .values({ tenantId: viewer.tenantId, offeringId: step.to.id, epoch: line.epoch })
        .returning({ id: s.gradeSheets.id, status: s.gradeSheets.status });
    }
    if (sheet.status !== "rascunho" && sheet.status !== "devolvida") {
      throw new StudentRecordError(`A pauta de ${step.to.discipline} da turma ${codes.to} já não aceita estudantes.`);
    }
    await tx.update(s.grades).set({ gradeSheetId: sheet.id, updatedBy: viewer.userId, updatedAt: new Date() }).where(eq(s.grades.id, line.id));
    const entry = { tenantId: viewer.tenantId, gradeId: line.id, action: "transferencia" as const, field: "turma", oldValue: codes.from, newValue: codes.to, reason, actorUserId: viewer.userId };
    await tx.insert(s.gradeAuditLog).values([
      { ...entry, gradeSheetId: line.sheetId },
      { ...entry, gradeSheetId: sheet.id },
    ]);
  }
  // An admission to the exam despite absences goes too, unless the new disciplina already has one.
  if (step.admission) {
    const [already] = await tx
      .select({ id: s.examAdmissions.id })
      .from(s.examAdmissions)
      .where(and(eq(s.examAdmissions.studentId, studentId), eq(s.examAdmissions.offeringId, step.to.id), isNull(s.examAdmissions.revokedAt)));
    if (!already) {
      await tx
        .update(s.examAdmissions)
        .set({ offeringId: step.to.id })
        .where(and(eq(s.examAdmissions.studentId, studentId), eq(s.examAdmissions.offeringId, step.from.id), isNull(s.examAdmissions.revokedAt)));
    }
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Move the student to another turma of the current academic year (or out of
 * any), and set the regime. Their disciplinas follow (see turmaChangePlan):
 * grades and attendance already recorded go with them to the same disciplina
 * of the new turma, which needs a reason; disciplinas whose pauta is closed
 * stay with the old turma. Refused, with every reason, if anything recorded
 * can't go. The docentes of both turmas are told what came or went.
 */
export async function changeClassGroup(viewer: Viewer, studentId: string, input: { classGroupId: string | null; regime: Regime; reason?: string }) {
  assertRegistrar(viewer);
  if (!(input.regime in REGIME_LABEL)) throw new StudentRecordError("Regime inválido.");
  const reason = (input.reason ?? "").replace(/\s+/g, " ").trim();
  if (reason.length > 300) throw new StudentRecordError("Verifique os dados.", { motivo: "No máximo 300 caracteres." });
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Não há ano lectivo actual.");
  const result = await db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    if (student.status !== "matriculado" && student.status !== "inscrito") {
      throw new StudentRecordError(`A matrícula está ${ENROLLMENT_LABEL[student.status].replace("Matrícula ", "").toLowerCase()}: não se muda de turma.`);
    }
    const [enrolled] = await tx
      .select({ id: s.enrollments.id })
      .from(s.enrollments)
      .where(and(eq(s.enrollments.studentId, student.id), eq(s.enrollments.academicYearId, ay.id)));
    if (!enrolled) throw new StudentRecordError(`O estudante não tem matrícula em ${ay.label}: renove-a primeiro.`);

    let target: typeof s.classGroups.$inferSelect | null = null;
    if (input.classGroupId) {
      [target] = await tx
        .select()
        .from(s.classGroups)
        .where(and(eq(s.classGroups.id, input.classGroupId), eq(s.classGroups.tenantId, viewer.tenantId)));
      if (!target || target.academicYearId !== ay.id || target.courseId !== student.courseId) {
        throw new StudentRecordError("Escolha uma turma do curso do estudante, no ano lectivo actual.");
      }
      if (target.yearOfStudy !== student.currentYearOfStudy) {
        throw new StudentRecordError(`A turma ${target.code} é do ${ordinalYear(target.yearOfStudy)}; o estudante está no ${ordinalYear(student.currentYearOfStudy)}.`);
      }
    }
    const sameTurma = (target?.id ?? null) === student.classGroupId;
    if (sameTurma && input.regime === student.regime) return { changed: false as const };

    const [oldGroup] = student.classGroupId
      ? await tx.select({ id: s.classGroups.id, code: s.classGroups.code, academicYearId: s.classGroups.academicYearId }).from(s.classGroups).where(eq(s.classGroups.id, student.classGroupId))
      : [];
    const from = oldGroup && oldGroup.academicYearId === ay.id ? { id: oldGroup.id, code: oldGroup.code } : null;
    const to = target ? { id: target.id, code: target.code } : null;
    const steps = sameTurma ? [] : await turmaChangePlan(tx, viewer.tenantId, student.id, from, to, ay.id);
    const blocked = steps.filter((x) => x.kind === "blocked");
    if (blocked.length) {
      throw new StudentRecordError(
        `Não pode mudar de turma: ${blocked.map((b) => `${b.discipline} (${b.why})`).join("; ")}.`,
      );
    }
    const moves = steps.filter((x) => x.kind === "move");
    if (moves.length && reason.length < 5) {
      throw new StudentRecordError("Verifique os dados.", {
        motivo: "Indique o motivo: as notas e presenças já registadas passam para a nova turma, e os docentes são avisados.",
      });
    }

    const codes = { from: from?.code ?? "—", to: to?.code ?? "—" };
    for (const m of moves) await carryRecords(tx, viewer, student.id, m, codes, reason);
    const leaving = steps.flatMap((x) => (x.kind === "move" || x.kind === "switch" || x.kind === "leave" ? [x.from.id] : []));
    if (leaving.length) {
      await tx.delete(s.offeringEnrollments).where(and(eq(s.offeringEnrollments.studentId, student.id), inArray(s.offeringEnrollments.offeringId, leaving)));
    }
    // A disciplina of the new turma the student didn't have is joined only with its precedences met.
    const joins = steps.flatMap((x) => (x.kind === "join" ? [x.to] : []));
    const keeping = steps.flatMap((x) => (x.kind === "move" || x.kind === "switch" ? [x.to.disciplineId] : x.kind === "stay" ? [x.from.disciplineId] : []));
    const out = joins.length ? await leftOut(tx, viewer.tenantId, student.id, [...new Set(joins.map((j) => j.disciplineId))], keeping) : new Map();
    const skipped = leftOutText(new Map(joins.map((j) => [j.disciplineId, j.discipline])), out);
    const joining = steps.flatMap((x) =>
      x.kind === "move" || x.kind === "switch" ? [x.to.id] : x.kind === "join" && !out.has(x.to.disciplineId) ? [x.to.id] : [],
    );
    let joined = 0;
    if (joining.length) {
      const added = await tx
        .insert(s.offeringEnrollments)
        .values(joining.map((offeringId) => ({ tenantId: viewer.tenantId, offeringId, studentId: student.id })))
        .onConflictDoNothing()
        .returning({ offeringId: s.offeringEnrollments.offeringId });
      joined = added.length;
      await notifyOutgrownRooms(tx, viewer.tenantId, new Map(added.map((a) => [a.offeringId, 1])));
    }
    await tx.update(s.students).set({ classGroupId: target?.id ?? null, regime: input.regime }).where(eq(s.students.id, student.id));

    const stays = steps.filter((x) => x.kind === "stay");
    const what = [
      !sameTurma ? `turma de ${oldGroup?.code ?? "nenhuma"} para ${target?.code ?? "nenhuma"}` : null,
      input.regime !== student.regime ? `regime de ${REGIME_LABEL[student.regime]} para ${REGIME_LABEL[input.regime]}` : null,
    ].filter(Boolean);
    const carried = moves.map((m) => `${m.from.discipline} (${plural(m.lessons, "aula", "aulas")}${m.grades ? ", notas" : ""}${m.admission ? ", admissão a exame" : ""})`);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.turma_alterada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Mudou ${user.fullName} (${student.studentNumber}): ${what.join("; ")}${carried.length ? `; passaram para a nova turma: ${carried.join(", ")}` : ""}${
          stays.length ? `; ficam na turma ${codes.from}: ${stays.map((x) => x.from.discipline).join(", ")}` : ""
        }${skipped ? `; não inscrito em ${skipped}` : ""}${reason ? `. Motivo: ${reason}` : ""}`,
        metadata: {
          from: { classGroupId: student.classGroupId, regime: student.regime },
          to: { classGroupId: target?.id ?? null, regime: input.regime },
          moved: moves.map((m) => ({ from: m.from.id, to: m.to.id, lessons: m.lessons, grades: m.grades, admission: m.admission })),
          stayed: stays.map((x) => x.from.id),
          reason: reason || undefined,
        },
      },
      tx,
    );
    const carriedNote = moves.length
      ? ` As notas e presenças de ${moves.length === 1 ? moves[0].from.discipline : `${moves.length} disciplinas`} passaram para a nova turma.`
      : "";
    const stayNote = stays.length ? ` ${stays.map((x) => x.from.discipline).join(", ")} ${stays.length === 1 ? "fica" : "ficam"} com a turma ${codes.from}.` : "";
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: target && !sameTurma ? `Mudou para a turma ${target.code}` : "A sua matrícula foi alterada",
      body: `A secretaria alterou ${what.join(" e ")}.${joined ? " O horário e as disciplinas já são os da nova turma." : ""}${carriedNote}${stayNote}${
        skipped ? ` Não ficou inscrito(a) em ${skipped}.` : ""
      }`,
      href: "/estudante/horario",
    });
    // Each docente concerned: the one who loses the student and the one who gains them, with what came along.
    const notices = new Map<string, { title: string; body: string; href: string }>();
    for (const m of moves) {
      if (m.from.lecturerUserId) {
        notices.set(`${m.from.lecturerUserId}:${m.from.id}`, {
          title: `${user.fullName} saiu da turma ${codes.from}`,
          body: `Mudou para a turma ${codes.to} em ${m.from.discipline}. As notas e presenças já registadas foram com o estudante. Motivo: ${reason}`,
          href: `/docente/presencas/${m.from.id}`,
        });
      }
      if (m.to.lecturerUserId) {
        notices.set(`${m.to.lecturerUserId}:${m.to.id}`, {
          title: `${user.fullName} entrou na turma ${codes.to}`,
          body: `Vem da turma ${codes.from} em ${m.to.discipline}, com ${plural(m.lessons, "aula registada", "aulas registadas")}${m.grades ? " e notas já lançadas na pauta" : ""}. Contam para a sua disciplina.`,
          href: `/docente/presencas/${m.to.id}`,
        });
      }
    }
    if (notices.size) {
      await tx.insert(s.notifications).values(
        [...notices.entries()].map(([key, n]) => ({ tenantId: viewer.tenantId, userId: key.split(":")[0], kind: "academico" as const, ...n })),
      );
    }
    return { changed: true as const, disciplines: joined, carried: moves.map((m) => m.to.id), studentId: student.id, leftOut: skipped };
  });
  // The warnings follow the attendance to the new turma's disciplinas.
  if (result.changed && result.carried.length) {
    const policy = await loadPolicy(db, viewer.tenantId);
    for (const offeringId of result.carried) await refreshAlerts(db, viewer.tenantId, offeringId, policy, [result.studentId]);
  }
  return result;
}

/**
 * Suspend, annul, reactivate or close a student's matrícula (see
 * STATUS_CHANGES). The current year's enrolment follows. A reason is required
 * and goes to the log and to the student.
 */
export async function changeStudentStatus(viewer: Viewer, studentId: string, to: StudentStatus, reason: string) {
  assertRegistrar(viewer);
  const why = reason.trim();
  if (why.length < 5) throw new StudentRecordError("Indique o motivo.", { motivo: "Indique o motivo (para o registo e para o estudante)." });
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    if (!canChangeStatus(student.status, to)) {
      throw new StudentRecordError(`Uma matrícula ${ENROLLMENT_LABEL[student.status].toLowerCase()} não passa a ${ENROLLMENT_LABEL[to].toLowerCase()}.`);
    }
    await tx.update(s.students).set({ status: to }).where(eq(s.students.id, student.id));
    if (ay && to !== "concluido") {
      await tx
        .update(s.enrollments)
        .set({ status: to })
        .where(and(eq(s.enrollments.studentId, student.id), eq(s.enrollments.academicYearId, ay.id)));
    }
    const done = {
      matriculado: `Reactivou a matrícula de ${user.fullName}`,
      suspenso: `Suspendeu a matrícula de ${user.fullName}`,
      anulado: `Anulou a matrícula de ${user.fullName}`,
      concluido: `Registou a conclusão do curso de ${user.fullName}`,
      inscrito: `Alterou a matrícula de ${user.fullName}`,
    }[to];
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.estado",
        entityType: "estudante",
        entityId: student.id,
        summary: `${done} (${student.studentNumber}): ${why}`,
        metadata: { from: student.status, to, reason: why },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: to === "matriculado" ? "A sua matrícula foi reactivada" : to === "concluido" ? "Curso concluído" : `${ENROLLMENT_LABEL[to]}`,
      body: `${to === "concluido" ? "A secretaria registou a conclusão do seu curso" : `A secretaria alterou o estado da sua matrícula para "${ENROLLMENT_LABEL[to].toLowerCase()}"`}. Motivo: ${why}`,
      href: "/estudante/perfil",
    });
    return { from: student.status, to };
  });
}

/**
 * Renew the matrícula for the current academic year: the year's enrolment,
 * the curricular year and turma, the turma's disciplinas and, when asked,
 * the year's charges from the course's fee plan. Once per year; only for a
 * student whose matrícula is active.
 */
export async function renewEnrolment(
  viewer: Viewer,
  studentId: string,
  input: { yearOfStudy: number; classGroupId: string | null; generateFees: boolean },
) {
  assertRegistrar(viewer);
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Defina o ano lectivo actual antes de renovar matrículas.");
  const today = todayInLuanda();
  return db.transaction(async (tx) => {
    const { student, user, course } = await lockStudent(tx, viewer, studentId);
    if (student.status !== "matriculado" && student.status !== "inscrito") {
      throw new StudentRecordError(
        student.status === "suspenso"
          ? "A matrícula está suspensa: reactive-a antes de a renovar."
          : `Uma matrícula ${ENROLLMENT_LABEL[student.status].toLowerCase()} não se renova.`,
      );
    }
    const [existing] = await tx
      .select({ id: s.enrollments.id })
      .from(s.enrollments)
      .where(and(eq(s.enrollments.studentId, student.id), eq(s.enrollments.academicYearId, ay.id)));
    if (existing) throw new StudentRecordError(`A matrícula de ${ay.label} já está feita.`);
    const y = input.yearOfStudy;
    if (!Number.isInteger(y) || y < 1 || y > course.durationYears) {
      throw new StudentRecordError("Verifique os dados.", { ano: `Ano curricular entre 1 e ${course.durationYears}.` });
    }
    let target: typeof s.classGroups.$inferSelect | null = null;
    if (input.classGroupId) {
      [target] = await tx
        .select()
        .from(s.classGroups)
        .where(and(eq(s.classGroups.id, input.classGroupId), eq(s.classGroups.tenantId, viewer.tenantId)));
      if (!target || target.academicYearId !== ay.id || target.courseId !== student.courseId) {
        throw new StudentRecordError("Verifique os dados.", { turma: "Escolha uma turma do curso, no ano lectivo actual." });
      }
      if (target.yearOfStudy !== y) throw new StudentRecordError("Verifique os dados.", { turma: `A turma ${target.code} é do ${ordinalYear(target.yearOfStudy)}.` });
    }

    await tx.insert(s.enrollments).values({ tenantId: viewer.tenantId, studentId: student.id, academicYearId: ay.id, yearOfStudy: y, status: "matriculado" });
    await tx.update(s.students).set({ currentYearOfStudy: y, classGroupId: target?.id ?? null }).where(eq(s.students.id, student.id));

    let disciplines = 0;
    let skipped = "";
    if (target) {
      const all = await turmaOfferings(tx, viewer.tenantId, target.id, ay.id);
      // A disciplina whose precedence isn't met is left out (one taught earlier this year counts as being taken).
      const out = await leftOut(tx, viewer.tenantId, student.id, [...new Set(all.map((o) => o.disciplineId))]);
      skipped = leftOutText(new Map(all.map((o) => [o.disciplineId, o.discipline])), out);
      const offerings = all.filter((o) => !out.has(o.disciplineId));
      if (offerings.length) {
        const added = await tx
          .insert(s.offeringEnrollments)
          .values(offerings.map((o) => ({ tenantId: viewer.tenantId, offeringId: o.id, studentId: student.id })))
          .onConflictDoNothing()
          .returning({ offeringId: s.offeringEnrollments.offeringId });
        disciplines = added.length;
        await notifyOutgrownRooms(tx, viewer.tenantId, new Map(added.map((a) => [a.offeringId, 1])));
      }
    }

    let invoices = 0;
    if (input.generateFees) {
      const [plan] = await tx
        .select()
        .from(s.feePlans)
        .where(and(eq(s.feePlans.tenantId, viewer.tenantId), eq(s.feePlans.academicYearId, ay.id), eq(s.feePlans.courseId, student.courseId)));
      if (!plan) throw new StudentRecordError(`O curso não tem plano de propinas para ${ay.label}. Defina-o em Propinas, ou renove sem lançar as facturas.`);
      const rows = feeInvoices({
        tenantId: viewer.tenantId,
        studentId: student.id,
        studentNumber: student.studentNumber,
        ay,
        plan,
        thisMonth: today.slice(0, 7),
        enrollmentDue: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
      });
      // A charge already there (same reference) is not issued twice.
      const created = await tx.insert(s.invoices).values(rows).onConflictDoNothing().returning({ id: s.invoices.id });
      invoices = created.length;
    }

    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.matricula_renovada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Renovou a matrícula de ${user.fullName} (${student.studentNumber}) para ${ay.label}: ${ordinalYear(y)}${target ? `, turma ${target.code}` : ""}${invoices ? `, ${invoices} facturas` : ""}${
          skipped ? `; não inscrito em ${skipped}` : ""
        }`,
        metadata: { academicYearId: ay.id, yearOfStudy: y, classGroupId: target?.id ?? null, invoices, disciplines, ...(skipped ? { leftOut: skipped } : {}) },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Matrícula renovada para ${ay.label}`,
      body: `${ordinalYear(y)}${target ? `, turma ${target.code}` : ""}.${invoices ? " As propinas do ano já estão em Propinas." : ""}${
        skipped ? ` Não ficou inscrito(a) em ${skipped}.` : ""
      }`,
      href: invoices ? "/estudante/propinas" : "/estudante/perfil",
    });
    return { academicYear: ay.label, disciplines, invoices, leftOut: skipped };
  });
}

/* ───────────── Disciplinas owed, taken with another turma ───────────── */

/**
 * The offerings of the current academic year in the student's course, with
 * what the Secretaria needs to know about each for this student.
 */
async function courseOfferings(tx: Pick<DB, "select">, tenantId: string, studentId: string, courseId: string, academicYearId: string) {
  return tx
    .select({
      id: s.offerings.id,
      disciplineId: s.offerings.disciplineId,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      yearOfStudy: s.disciplines.yearOfStudy,
      classGroupId: s.offerings.classGroupId,
      classCode: s.classGroups.code,
      semester: s.semesters.label,
      // The época normal pauta: still open to new students while the docente is entering it.
      sheetStatus: sql<string | null>`(select gs.status from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' limit 1)`,
      enrolled: sql<boolean>`exists (select 1 from offering_enrollments oe where oe.offering_id = ${s.offerings.id} and oe.student_id = ${studentId})`,
    })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(and(eq(s.offerings.tenantId, tenantId), eq(s.semesters.academicYearId, academicYearId), eq(s.disciplines.courseId, courseId)))
    .orderBy(asc(s.semesters.startsOn), asc(s.disciplines.yearOfStudy), asc(s.disciplines.code), asc(s.classGroups.code));
}

/** Disciplinas the student has passed, in any época of a published pauta. */
async function passedDisciplines(tx: Pick<DB, "select">, studentId: string) {
  const rows = await tx
    .select({ disciplineId: s.offerings.disciplineId, result: s.grades.result })
    .from(s.grades)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .where(and(eq(s.grades.studentId, studentId), eq(s.gradeSheets.status, "publicada")));
  return new Set(rows.filter((r) => r.result && isPassing(r.result)).map((r) => r.disciplineId));
}

type Student = { id: string; courseId: string; classGroupId: string | null; currentYearOfStudy: number };

/**
 * What the student takes with other turmas this year, and what they may still
 * take: disciplinas of an earlier year of the course not yet passed, opened
 * this academic year for another turma, not already taken this year, whose
 * pauta the docente is still entering.
 */
async function owedPicture(tx: Pick<DB, "select">, tenantId: string, st: Student, academicYearId: string) {
  const all = await courseOfferings(tx, tenantId, st.id, st.courseId, academicYearId);
  const passed = await passedDisciplines(tx, st.id);
  const takenThisYear = new Set(all.filter((o) => o.enrolled).map((o) => o.disciplineId));
  // Owed disciplinas are of earlier years; one of this year in another turma is the old turma's, kept on a turma change.
  const taking = all.filter((o) => o.enrolled && o.classGroupId !== st.classGroupId && o.yearOfStudy < st.currentYearOfStudy);
  const open = all.filter(
    (o) =>
      o.classGroupId !== st.classGroupId &&
      o.yearOfStudy < st.currentYearOfStudy &&
      !passed.has(o.disciplineId) &&
      !takenThisYear.has(o.disciplineId) &&
      (o.sheetStatus === "rascunho" || o.sheetStatus === "devolvida"),
  );
  // The student's own turma's disciplinas they aren't in: left out for a precedence, or taken out since.
  const ownLeftOut = all.filter(
    (o) =>
      st.classGroupId !== null &&
      o.classGroupId === st.classGroupId &&
      !passed.has(o.disciplineId) &&
      !takenThisYear.has(o.disciplineId) &&
      (o.sheetStatus === "rascunho" || o.sheetStatus === "devolvida"),
  );
  // Each with the precedences the student lacks for it (none: may be added).
  const ids = [...new Set([...open, ...ownLeftOut].map((o) => o.disciplineId))];
  const gaps = (await precedenceGaps(tx, tenantId, [st.id], ids)).get(st.id);
  const choices = open.map((o) => ({ ...o, missing: gaps?.get(o.disciplineId) ?? null }));
  const leftOutOfTurma = ownLeftOut.map((o) => ({ ...o, missing: gaps?.get(o.disciplineId) ?? null }));
  return { taking, choices, leftOutOfTurma };
}

/** The student's page: disciplinas taken with other turmas, those that can be added, and the student's clashes. */
export async function getOwedDisciplines(viewer: Viewer, studentId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const [st] = await db
    .select({ id: s.students.id, courseId: s.students.courseId, classGroupId: s.students.classGroupId, currentYearOfStudy: s.students.currentYearOfStudy })
    .from(s.students)
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!st) return null;
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  const [semester] = await db
    .select({ id: s.semesters.id })
    .from(s.semesters)
    .where(and(eq(s.semesters.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true)));
  const clashes = await studentClashes(db, viewer.tenantId, st.id, semester?.id ?? null);
  const alerts = await precedenceAlerts(db, viewer.tenantId, st.id);
  const alertBusy = await recordsIn(db, st.id, alerts.map((a) => a.offeringId));
  const withoutPrecedence = alerts.map((a) => ({ ...a, hasRecords: alertBusy.has(a.offeringId) }));
  const waivers = await activeWaivers(db, st.id);
  if (!ay) return { taking: [], choices: [], clashes, withoutPrecedence, leftOutOfTurma: [], waivers, waivable: waivableFrom(withoutPrecedence) };
  const { taking, choices, leftOutOfTurma } = await owedPicture(db, viewer.tenantId, st, ay.id);
  const busy = await recordsIn(db, st.id, taking.map((o) => o.id));
  return {
    taking: taking.map((o) => ({ ...o, hasRecords: busy.has(o.id) })),
    choices,
    clashes,
    withoutPrecedence,
    leftOutOfTurma,
    waivers,
    waivable: waivableFrom([...withoutPrecedence, ...leftOutOfTurma, ...choices]),
  };
}

/**
 * Put the student in a disciplina still owed, with another turma. The student
 * is told; their lessons and tests from it show in their timetable. Returns
 * how many of the student's lessons and tests now clash with it (allowed).
 */
export async function enrolInOwedDiscipline(viewer: Viewer, studentId: string, offeringId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Não há ano lectivo em curso.");
  const picked = await db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    if (student.status !== "matriculado" && student.status !== "inscrito") {
      throw new StudentRecordError(`A matrícula está ${ENROLLMENT_LABEL[student.status].toLowerCase()}: reactive-a primeiro.`);
    }
    const { choices, leftOutOfTurma } = await owedPicture(tx, viewer.tenantId, student, ay.id);
    const offering = [...choices, ...leftOutOfTurma].find((o) => o.id === offeringId);
    if (!offering) throw new StudentRecordError("Verifique os dados.", { disciplina: "Escolha uma disciplina da lista." });
    if (offering.missing) throw new StudentRecordError(`Não pode ser inscrito em ${offering.discipline}: ${missingText(offering.missing)}.`);
    const added = await tx
      .insert(s.offeringEnrollments)
      .values({ tenantId: viewer.tenantId, offeringId: offering.id, studentId: student.id })
      .onConflictDoNothing()
      .returning({ offeringId: s.offeringEnrollments.offeringId });
    if (!added.length) throw new StudentRecordError("O estudante já está inscrito nesta disciplina.");
    await notifyOutgrownRooms(tx, viewer.tenantId, new Map([[offering.id, 1]]));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.disciplina_inscrita",
        entityType: "estudante",
        entityId: student.id,
        summary: `Inscreveu ${user.fullName} (${student.studentNumber}) em ${offering.discipline} (${offering.code}), com a turma ${offering.classCode}, ${offering.semester}`,
        metadata: { offeringId: offering.id },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Inscrito em ${offering.discipline}`,
      body: `A secretaria inscreveu-o em ${offering.discipline}, com a turma ${offering.classCode} (${offering.semester}). As aulas e as provas já estão no seu horário.`,
      href: "/estudante/horario",
    });
    return offering;
  });
  const [semester] = await db
    .select({ id: s.semesters.id })
    .from(s.semesters)
    .where(and(eq(s.semesters.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true)));
  const clashes = await studentClashes(db, viewer.tenantId, studentId, semester?.id ?? null);
  const involves = (pair: { offeringId: string }[]) => pair.some((x) => x.offeringId === picked.id);
  return {
    discipline: picked.discipline,
    lessonClashes: clashes.lessons.filter(involves).length,
    examClashes: clashes.exams.filter(involves).length,
  };
}

/* ───────────── Dispensas de precedência ───────────── */

type Missing = { disciplineId: string; discipline: string; code: string; missing: { id: string; code: string; name: string }[] | null };

/** The disciplinas the Secretaria may let the student into without the precedências, from what the page shows them lacking. */
function waivableFrom(rows: Missing[]) {
  const out = new Map<string, { disciplineId: string; discipline: string; code: string; missing: { id: string; code: string; name: string }[] }>();
  for (const r of rows) if (r.missing && !out.has(r.disciplineId)) out.set(r.disciplineId, { disciplineId: r.disciplineId, discipline: r.discipline, code: r.code, missing: r.missing });
  return [...out.values()];
}

/** The student's dispensas in force, for their page. */
async function activeWaivers(db: Pick<DB, "select">, studentId: string) {
  return db
    .select({
      id: s.precedenceWaivers.id,
      disciplineId: s.precedenceWaivers.disciplineId,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      reason: s.precedenceWaivers.reason,
      grantedAt: s.precedenceWaivers.grantedAt,
      grantedBy: s.users.fullName,
    })
    .from(s.precedenceWaivers)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.precedenceWaivers.disciplineId))
    .innerJoin(s.users, eq(s.users.id, s.precedenceWaivers.grantedBy))
    .where(and(eq(s.precedenceWaivers.studentId, studentId), isNull(s.precedenceWaivers.revokedAt)))
    .orderBy(asc(s.disciplines.yearOfStudy), asc(s.disciplines.semesterNumber), asc(s.disciplines.code));
}

/**
 * Let the student into a disciplina without the precedências they lack
 * (dispensa), with a reason: an equivalence from a transfer, a decision of
 * the direcção. Renewals, turma changes and disciplinas owed then take it,
 * and a flag on it goes away. The student is told.
 */
export async function waivePrecedence(viewer: Viewer, studentId: string, disciplineId: string, reason: string) {
  assertRegistrar(viewer);
  const why = reason.trim();
  if (why.length < 5 || why.length > 300) throw new StudentRecordError("Verifique os dados.", { motivo: "Indique o motivo (5 a 300 caracteres)." });
  if (!/^[0-9a-f-]{36}$/i.test(disciplineId)) throw new StudentRecordError("Verifique os dados.", { disciplina: "Escolha uma disciplina da lista." });
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    const [d] = await tx
      .select()
      .from(s.disciplines)
      .where(and(eq(s.disciplines.id, disciplineId), eq(s.disciplines.tenantId, viewer.tenantId), eq(s.disciplines.courseId, student.courseId)));
    if (!d) throw new StudentRecordError("Verifique os dados.", { disciplina: "Escolha uma disciplina do curso do estudante." });
    const missing = (await precedenceGaps(tx, viewer.tenantId, [student.id], [d.id])).get(student.id)?.get(d.id);
    if (!missing) throw new StudentRecordError(`O estudante cumpre as precedências de ${d.name}, ou já tem dispensa delas.`);
    await tx.insert(s.precedenceWaivers).values({ tenantId: viewer.tenantId, studentId: student.id, disciplineId: d.id, reason: why, grantedBy: viewer.userId });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.precedencia_dispensada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Dispensou ${user.fullName} (${student.studentNumber}) das precedências de ${d.name} (${d.code}): ${missing.map((m) => m.code).join(", ")}. Motivo: ${why}`,
        metadata: { disciplineId: d.id, missing: missing.map((m) => m.code) },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Dispensa de precedência: ${d.name}`,
      body: `A secretaria dispensou-o(a) de ${missing.length === 1 ? "ter feito" : "ter feito as disciplinas"} ${requiredList(missing)} para frequentar ${d.name}. Motivo: ${why}`,
      href: "/estudante",
    });
    return d.name;
  });
}

/** End a dispensa: from then on the precedências count again (a student taking the disciplina is flagged, not taken out). */
export async function revokePrecedenceWaiver(viewer: Viewer, studentId: string, waiverId: string) {
  assertRegistrar(viewer);
  if (!/^[0-9a-f-]{36}$/i.test(waiverId)) throw new StudentRecordError("Dispensa não encontrada.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    const [w] = await tx
      .select({ id: s.precedenceWaivers.id, discipline: s.disciplines.name, code: s.disciplines.code })
      .from(s.precedenceWaivers)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.precedenceWaivers.disciplineId))
      .where(and(eq(s.precedenceWaivers.id, waiverId), eq(s.precedenceWaivers.studentId, student.id), isNull(s.precedenceWaivers.revokedAt)));
    if (!w) throw new StudentRecordError("Dispensa não encontrada, ou já terminada.");
    await tx.update(s.precedenceWaivers).set({ revokedAt: new Date(), revokedBy: viewer.userId }).where(eq(s.precedenceWaivers.id, w.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.dispensa_terminada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Terminou a dispensa de precedências de ${user.fullName} (${student.studentNumber}) em ${w.discipline} (${w.code})`,
        metadata: { waiverId: w.id },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Dispensa terminada: ${w.discipline}`,
      body: `A dispensa de precedências em ${w.discipline} terminou: para se inscrever nela, conta outra vez ter feito as precedências.`,
      href: "/estudante",
    });
    return w.discipline;
  });
}

/**
 * Take the student out of a disciplina whose precedence they no longer meet
 * (precedenceAlerts), while it holds no grades or attendance for them. Usually
 * before its semester starts: the required one's pauta is published first.
 */
export async function leaveWithoutPrecedence(viewer: Viewer, studentId: string, offeringId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    const alert = (await precedenceAlerts(tx, viewer.tenantId, student.id)).find((a) => a.offeringId === offeringId);
    if (!alert) throw new StudentRecordError("O estudante cumpre as precedências dessa disciplina, ou já não está inscrito nela.");
    if ((await recordsIn(tx, student.id, [alert.offeringId])).size) {
      throw new StudentRecordError(`O estudante já tem notas ou presenças em ${alert.discipline}: não pode sair da disciplina.`);
    }
    await tx.delete(s.offeringEnrollments).where(and(eq(s.offeringEnrollments.studentId, student.id), eq(s.offeringEnrollments.offeringId, alert.offeringId)));
    const why = missingText(alert.missing);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.disciplina_retirada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Retirou ${user.fullName} (${student.studentNumber}) de ${alert.discipline} (${alert.code}), turma ${alert.classCode}: ${why}`,
        metadata: { offeringId: alert.offeringId, missing: alert.missing.map((m) => m.code) },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Saiu de ${alert.discipline}`,
      body: `A secretaria retirou a sua inscrição em ${alert.discipline} (turma ${alert.classCode}): ${why}. Poderá inscrever-se quando a tiver feito.`,
      href: "/estudante/horario",
    });
    return alert.discipline;
  });
}

/** Take the student out of a disciplina taken with another turma, while it holds no grades or attendance for them. */
export async function leaveOwedDiscipline(viewer: Viewer, studentId: string, offeringId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Não há ano lectivo em curso.");
  return db.transaction(async (tx) => {
    const { student, user } = await lockStudent(tx, viewer, studentId);
    const { taking } = await owedPicture(tx, viewer.tenantId, student, ay.id);
    const offering = taking.find((o) => o.id === offeringId);
    if (!offering) throw new StudentRecordError("O estudante não está inscrito nessa disciplina noutra turma.");
    if ((await recordsIn(tx, student.id, [offering.id])).size) {
      throw new StudentRecordError(`O estudante já tem notas ou presenças em ${offering.discipline}: não pode sair da disciplina.`);
    }
    await tx.delete(s.offeringEnrollments).where(and(eq(s.offeringEnrollments.studentId, student.id), eq(s.offeringEnrollments.offeringId, offering.id)));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.disciplina_retirada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Retirou ${user.fullName} (${student.studentNumber}) de ${offering.discipline} (${offering.code}), turma ${offering.classCode}`,
        metadata: { offeringId: offering.id },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Saiu de ${offering.discipline}`,
      body: `A secretaria retirou a sua inscrição em ${offering.discipline} com a turma ${offering.classCode}. As aulas e as provas saíram do seu horário.`,
      href: "/estudante/horario",
    });
    return offering.discipline;
  });
}
