import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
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
    .select({ courseId: s.students.courseId, durationYears: s.courses.durationYears })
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
  return {
    academicYear: ay ? { id: ay.id, label: ay.label } : null,
    currentEnrolment: enrolment ?? null,
    durationYears: st.durationYears,
    classGroups,
    hasFeePlan: Boolean(plan),
    history,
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
 * The offerings of a turma in an academic year, and which of them already
 * hold grades or attendance for this student (those can't be left behind).
 */
async function turmaOfferings(tx: Tx, tenantId: string, classGroupId: string, academicYearId: string) {
  const rows = await tx
    .select({ id: s.offerings.id, discipline: s.disciplines.name })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .where(and(eq(s.offerings.tenantId, tenantId), eq(s.offerings.classGroupId, classGroupId), eq(s.semesters.academicYearId, academicYearId)));
  return rows;
}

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

/**
 * Move the student to another turma of the current academic year (or out of
 * any), and set the regime. Their disciplinas move with them: out of the old
 * turma's, into the new one's. Refused while the old turma's disciplinas hold
 * grades or attendance for the student, which would be left behind.
 */
export async function changeClassGroup(viewer: Viewer, studentId: string, input: { classGroupId: string | null; regime: Regime }) {
  assertRegistrar(viewer);
  if (!(input.regime in REGIME_LABEL)) throw new StudentRecordError("Regime inválido.");
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Não há ano lectivo actual.");
  return db.transaction(async (tx) => {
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
      ? await tx.select({ code: s.classGroups.code, academicYearId: s.classGroups.academicYearId }).from(s.classGroups).where(eq(s.classGroups.id, student.classGroupId))
      : [];
    let moved = 0;
    if (!sameTurma) {
      // Leave the old turma's disciplinas of this year, unless something is recorded there.
      if (student.classGroupId && oldGroup?.academicYearId === ay.id) {
        const old = await turmaOfferings(tx, viewer.tenantId, student.classGroupId, ay.id);
        const busy = await recordsIn(tx, student.id, old.map((o) => o.id));
        if (busy.size) {
          throw new StudentRecordError(
            `O estudante já tem notas ou presenças na turma ${oldGroup.code} em ${old.filter((o) => busy.has(o.id)).map((o) => o.discipline).join(", ")}. Não pode mudar de turma este ano sem as perder.`,
          );
        }
        if (old.length) {
          await tx
            .delete(s.offeringEnrollments)
            .where(and(eq(s.offeringEnrollments.studentId, student.id), inArray(s.offeringEnrollments.offeringId, old.map((o) => o.id))));
        }
      }
      if (target) {
        const offerings = await turmaOfferings(tx, viewer.tenantId, target.id, ay.id);
        if (offerings.length) {
          const added = await tx
            .insert(s.offeringEnrollments)
            .values(offerings.map((o) => ({ tenantId: viewer.tenantId, offeringId: o.id, studentId: student.id })))
            .onConflictDoNothing()
            .returning({ offeringId: s.offeringEnrollments.offeringId });
          moved = added.length;
          await notifyOutgrownRooms(tx, viewer.tenantId, new Map(added.map((a) => [a.offeringId, 1])));
        }
      }
    }
    await tx.update(s.students).set({ classGroupId: target?.id ?? null, regime: input.regime }).where(eq(s.students.id, student.id));

    const what = [
      !sameTurma ? `turma de ${oldGroup?.code ?? "nenhuma"} para ${target?.code ?? "nenhuma"}` : null,
      input.regime !== student.regime ? `regime de ${REGIME_LABEL[student.regime]} para ${REGIME_LABEL[input.regime]}` : null,
    ].filter(Boolean);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estudante.turma_alterada",
        entityType: "estudante",
        entityId: student.id,
        summary: `Mudou ${user.fullName} (${student.studentNumber}): ${what.join("; ")}`,
        metadata: { from: { classGroupId: student.classGroupId, regime: student.regime }, to: { classGroupId: target?.id ?? null, regime: input.regime } },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: target && !sameTurma ? `Mudou para a turma ${target.code}` : "A sua matrícula foi alterada",
      body: `A secretaria alterou ${what.join(" e ")}.${moved ? " O horário e as disciplinas já são os da nova turma." : ""}`,
      href: "/estudante/horario",
    });
    return { changed: true as const, disciplines: moved };
  });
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
    if (target) {
      const offerings = await turmaOfferings(tx, viewer.tenantId, target.id, ay.id);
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
        summary: `Renovou a matrícula de ${user.fullName} (${student.studentNumber}) para ${ay.label}: ${ordinalYear(y)}${target ? `, turma ${target.code}` : ""}${invoices ? `, ${invoices} facturas` : ""}`,
        metadata: { academicYearId: ay.id, yearOfStudy: y, classGroupId: target?.id ?? null, invoices, disciplines },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: user.id,
      kind: "academico",
      title: `Matrícula renovada para ${ay.label}`,
      body: `${ordinalYear(y)}${target ? `, turma ${target.code}` : ""}.${invoices ? " As propinas do ano já estão em Propinas." : ""}`,
      href: invoices ? "/estudante/propinas" : "/estudante/perfil",
    });
    return { academicYear: ay.label, disciplines, invoices };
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
  const taking = all.filter((o) => o.enrolled && o.classGroupId !== st.classGroupId);
  const choices = all.filter(
    (o) =>
      o.classGroupId !== st.classGroupId &&
      o.yearOfStudy < st.currentYearOfStudy &&
      !passed.has(o.disciplineId) &&
      !takenThisYear.has(o.disciplineId) &&
      (o.sheetStatus === "rascunho" || o.sheetStatus === "devolvida"),
  );
  return { taking, choices };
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
  if (!ay) return { taking: [], choices: [], clashes };
  const { taking, choices } = await owedPicture(db, viewer.tenantId, st, ay.id);
  const busy = await recordsIn(db, st.id, taking.map((o) => o.id));
  return { taking: taking.map((o) => ({ ...o, hasRecords: busy.has(o.id) })), choices, clashes };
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
    const { choices } = await owedPicture(tx, viewer.tenantId, student, ay.id);
    const offering = choices.find((o) => o.id === offeringId);
    if (!offering) throw new StudentRecordError("Verifique os dados.", { disciplina: "Escolha uma disciplina da lista." });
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
