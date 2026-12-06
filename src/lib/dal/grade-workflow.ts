import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { computeFor, EPOCH_RANK, isPassing, isValidGrade, type Epoch, type GradeResult, type GradingRules } from "@/lib/grading";
import { recordAudit } from "@/lib/audit";
import { ESPECIAL_REASONS, parseEspecialAdmission, reasonTally, type EspecialAdmission, type EspecialAdmissionInput } from "@/lib/especial";
import { EPOCH_LABEL, formatKz } from "@/lib/locale";
import { RESIT_FEE_NAME } from "@/lib/recurso-fee";
import { can, canAny } from "@/lib/permissions";
import { absenceExclusions, admittedDespiteAbsences } from "./attendance";
import { notifyLostPrecedences, pautaPrecedenceGaps } from "./precedences";
import { prepareExam, TimetableError, writeExam } from "./timetable";
import type { Required } from "@/lib/precedences";
import { resolveScheme, sheetScheme } from "./rules";
import { courseInScope, isCourseInScope } from "./scope";
import {
  chargeResitFees,
  feeAuditNote,
  feeNotice,
  feeRequired,
  isExempt,
  owedOn,
  RecursoFeeError,
  recursoFeesOf,
  releaseEspecialFee,
  resitFeeCentsFor,
} from "./recurso-fees";

/**
 * Grade publication workflow
 *
 *   rascunho ──submit──▶ submetida ──validate──▶ validada ──publish──▶ publicada
 *      ▲                     │                       │
 *      └──── devolvida ◀─────┴──────── return ───────┘
 *
 * - Only the lecturer assigned to the offering enters grades and submits.
 * - Only academic administrators validate, return and publish.
 * - Every grade edit and every transition is written to grade_audit_log.
 * - Students below the attendance minimum (submitted lessons) are excluded from
 *   the exam: result "excluido", flagged excluded_for_absence. This is worked
 *   out again on every save and on submission and validation, so an accepted
 *   justification lifts it; validated and published pautas keep it as it was.
 * - Students read grades exclusively through `student.ts`, which filters on
 *   status = 'publicada'.
 * - Recurso and época especial pautas are opened by the Secretaria once the
 *   época normal pauta is published, for the students admitted to them (see
 *   openResitSheet). Only those students are on them, with the época normal's
 *   avaliação contínua carried over; the docente enters the exam only.
 */

export class WorkflowError extends Error {}

const { gradeSheets, grades, offerings, lecturers, gradeAuditLog } = schema;

const REVIEWERS = ["academic_admin", "institution_admin"] as const;

async function loadSheet(db: DB, viewer: Viewer, sheetId: string) {
  const [row] = await db
    .select({
      sheet: gradeSheets,
      offeringId: offerings.id,
      lecturerUserId: lecturers.userId,
      courseId: schema.disciplines.courseId,
      facultyId: schema.departments.facultyId,
    })
    .from(gradeSheets)
    .innerJoin(offerings, eq(offerings.id, gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, offerings.disciplineId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.disciplines.courseId))
    .innerJoin(schema.departments, eq(schema.departments.id, schema.courses.departmentId))
    .leftJoin(lecturers, eq(lecturers.id, offerings.lecturerId))
    .where(and(eq(gradeSheets.id, sheetId), eq(gradeSheets.tenantId, viewer.tenantId)));
  if (!row) throw new WorkflowError("Pauta não encontrada.");
  return row;
}

/** Reviewers limited to a faculty or course only act on pautas inside it. */
async function assertSheetInScope(db: DB, viewer: Viewer, courseId: string) {
  if (!(await isCourseInScope(viewer, courseId, db))) {
    throw new WorkflowError("Esta pauta está fora do seu âmbito.");
  }
}

function assertLecturerOwns(viewer: Viewer, lecturerUserId: string | null) {
  if (viewer.role !== "lecturer" || viewer.userId !== lecturerUserId) {
    throw new WorkflowError("Apenas o docente responsável pela disciplina pode alterar esta pauta.");
  }
}

async function enrolledStudentIds(db: DB, tenantId: string, offeringId: string) {
  const rows = await db
    .select({ studentId: schema.offeringEnrollments.studentId })
    .from(schema.offeringEnrollments)
    .where(
      and(
        eq(schema.offeringEnrollments.tenantId, tenantId),
        eq(schema.offeringEnrollments.offeringId, offeringId),
      ),
    );
  return new Set(rows.map((r) => r.studentId));
}

/** Who is on the pauta: everyone enrolled for the época normal; the admitted students (their grade rows) for a resit. */
async function rosterIds(db: DB, tenantId: string, sheet: { id: string; epoch: Epoch }, offeringId: string) {
  if (sheet.epoch === "normal") return enrolledStudentIds(db, tenantId, offeringId);
  const rows = await db
    .select({ studentId: grades.studentId })
    .from(grades)
    .where(and(eq(grades.tenantId, tenantId), eq(grades.gradeSheetId, sheet.id)));
  return new Set(rows.map((r) => r.studentId));
}

const NO_EXCLUSIONS = new Map<string, { rate: number }>();

export type GradeEntry = {
  studentId: string;
  continuous: number | null;
  exam: number | null;
  examAbsent: boolean;
};

const fmt = (v: number | boolean | null) =>
  v === null ? null : typeof v === "boolean" ? (v ? "sim" : "não") : String(v);

/**
 * Where the university requires the resit's fee paid first: refuse an exam
 * grade for these students while theirs is owed (an absence is always allowed).
 */
async function assertFeesPaid(db: DB, tenantId: string, sheetId: string, epoch: "recurso" | "especial", studentIds: string[]) {
  if (!studentIds.length || !(await feeRequired(db, tenantId))) return;
  const owed = await owedOn(db, sheetId);
  const unpaid = studentIds.filter((id) => owed.has(id));
  if (!unpaid.length) return;
  const names = await db
    .select({ name: schema.users.fullName })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(inArray(schema.students.id, unpaid))
    .orderBy(asc(schema.users.fullName));
  throw new WorkflowError(
    `A ${RESIT_FEE_NAME[epoch]} ainda não está paga: ${names.map((n) => n.name).join(", ")}. Só se lança o exame depois de pago na Tesouraria; até lá, só a falta.`,
  );
}

/** For submission and validation: the students with an exam grade whose fee is owed, when the fee is required. */
async function assertPautaFeesPaid(db: DB, tenantId: string, sheet: { id: string; epoch: Epoch }) {
  if (sheet.epoch === "normal") return;
  const withExam = await db
    .select({ studentId: grades.studentId })
    .from(grades)
    .where(and(eq(grades.gradeSheetId, sheet.id), isNotNull(grades.exam)));
  await assertFeesPaid(db, tenantId, sheet.id, sheet.epoch, withExam.map((g) => g.studentId));
}

/**
 * Save grades entered by the lecturer. Changing a value that was already
 * recorded requires a reason, which is kept in the audit log.
 */
export async function saveGrades(viewer: Viewer, sheetId: string, entries: GradeEntry[], reason: string) {
  const db = await getDb();
  const { sheet, offeringId, lecturerUserId } = await loadSheet(db, viewer, sheetId);
  assertLecturerOwns(viewer, lecturerUserId);
  if (sheet.status !== "rascunho" && sheet.status !== "devolvida") {
    throw new WorkflowError("Esta pauta já foi submetida e não pode ser editada.");
  }

  const { rules } = await resolveScheme(db, viewer.tenantId, offeringId);
  const resit = sheet.epoch !== "normal";
  const enrolled = await rosterIds(db, viewer.tenantId, sheet, offeringId);
  const excluded = resit ? NO_EXCLUSIONS : await absenceExclusions(db, viewer.tenantId, offeringId);

  for (const e of entries) {
    if (!enrolled.has(e.studentId)) {
      throw new WorkflowError(resit ? "Estudante não admitido a esta época." : "Estudante não inscrito nesta disciplina.");
    }
    for (const v of [e.continuous, e.exam]) {
      if (v !== null && !isValidGrade(v, rules)) {
        throw new WorkflowError(`As notas devem estar entre ${rules.scaleMin} e ${rules.scaleMax}.`);
      }
    }
  }

  const existing = await db
    .select()
    .from(grades)
    .where(and(eq(grades.tenantId, viewer.tenantId), eq(grades.gradeSheetId, sheetId)));
  const byStudent = new Map(existing.map((g) => [g.studentId, g]));
  const trimmedReason = reason.trim();
  if (resit) await assertFeesPaid(db, viewer.tenantId, sheetId, sheet.epoch as "recurso" | "especial", entries.filter((e) => !e.examAbsent && e.exam !== null && e.exam !== (byStudent.get(e.studentId)?.exam ?? null)).map((e) => e.studentId));

  await db.transaction(async (tx) => {
    for (const e of entries) {
      const prev = byStudent.get(e.studentId);
      const changes = (["continuous", "exam", "examAbsent"] as const).filter(
        (f) => (prev ? prev[f] : f === "examAbsent" ? false : null) !== e[f],
      );
      if (changes.length === 0) continue;
      if (resit && changes.includes("continuous")) {
        throw new WorkflowError("Nesta época só se lança o exame: a avaliação contínua é a da época normal.");
      }

      const excludedForAbsence = excluded.has(e.studentId);
      if (excludedForAbsence && (changes.includes("exam") || changes.includes("examAbsent")) && (e.exam !== null || e.examAbsent)) {
        throw new WorkflowError("Há estudantes excluídos do exame por faltas: não lhes pode ser lançada nota nem falta de exame.");
      }

      const isCorrection = changes.some((f) => prev && prev[f] !== null && prev[f] !== false);
      if (isCorrection && !trimmedReason) {
        throw new WorkflowError("Indique o motivo da alteração de notas já lançadas.");
      }

      const outcome = computeFor(sheet.epoch, { ...e, excludedForAbsence }, rules);
      const values = {
        continuous: e.continuous,
        exam: e.examAbsent ? null : e.exam,
        examAbsent: e.examAbsent,
        excludedForAbsence,
        final: outcome.final,
        result: outcome.result,
        updatedBy: viewer.userId,
        updatedAt: new Date(),
      };
      const [saved] = prev
        ? await tx.update(grades).set(values).where(eq(grades.id, prev.id)).returning()
        : await tx
            .insert(grades)
            .values({ ...values, tenantId: viewer.tenantId, gradeSheetId: sheetId, studentId: e.studentId })
            .returning();

      await tx.insert(gradeAuditLog).values(
        changes.map((field) => ({
          tenantId: viewer.tenantId,
          gradeSheetId: sheetId,
          gradeId: saved.id,
          action: (prev && prev[field] !== null && prev[field] !== false ? "alteracao" : "lancamento") as
            | "alteracao"
            | "lancamento",
          field,
          oldValue: prev ? fmt(prev[field]) : null,
          newValue: fmt(e[field]),
          reason: trimmedReason || null,
          actorUserId: viewer.userId,
        })),
      );
    }
  });
}

async function transition(
  db: DB,
  viewer: Viewer,
  sheetId: string,
  action: "submissao" | "validacao" | "publicacao" | "devolucao",
  set: Partial<typeof gradeSheets.$inferInsert>,
  reason: string | null = null,
) {
  await db.transaction(async (tx) => {
    await tx.update(gradeSheets).set(set).where(eq(gradeSheets.id, sheetId));
    await tx.insert(gradeAuditLog).values({
      tenantId: viewer.tenantId,
      gradeSheetId: sheetId,
      action,
      reason,
      actorUserId: viewer.userId,
    });
  });
}

/**
 * Recompute every grade with the regulation and the attendance in force;
 * returns the pending count. Students excluded for absences who have no grade
 * yet get one ("excluido"), so the pauta lists them and can be submitted.
 */
async function recompute(db: DB, tenantId: string, sheetId: string, offeringId: string, rules: GradingRules, epoch: Epoch = "normal") {
  const rows = await db
    .select()
    .from(grades)
    .where(and(eq(grades.tenantId, tenantId), eq(grades.gradeSheetId, sheetId)));
  if (epoch !== "normal") {
    // A resit: only the admitted students, no attendance exclusions.
    let pending = 0;
    for (const g of rows) {
      const o = computeFor(epoch, g, rules);
      if (o.result === "pendente") pending++;
      if (o.final !== g.final || o.result !== g.result) {
        await db.update(grades).set({ final: o.final, result: o.result }).where(eq(grades.id, g.id));
      }
    }
    return { pending, total: rows.length };
  }
  const excluded = await absenceExclusions(db, tenantId, offeringId);
  const enrolled = await enrolledStudentIds(db, tenantId, offeringId);
  let pending = 0;
  for (const g of rows) {
    const excludedForAbsence = excluded.has(g.studentId);
    const o = computeFor("normal", { ...g, excludedForAbsence }, rules);
    if (o.result === "pendente") pending++;
    if (o.final !== g.final || o.result !== g.result || excludedForAbsence !== g.excludedForAbsence) {
      await db.update(grades).set({ final: o.final, result: o.result, excludedForAbsence }).where(eq(grades.id, g.id));
    }
  }
  const graded = new Set(rows.map((g) => g.studentId));
  const missing = [...excluded.keys()].filter((id) => enrolled.has(id) && !graded.has(id));
  if (missing.length) {
    await db
      .insert(grades)
      .values(missing.map((studentId) => ({ tenantId, gradeSheetId: sheetId, studentId, excludedForAbsence: true, result: "excluido" as const })))
      .onConflictDoNothing();
  }
  return { pending, total: rows.length + missing.length };
}

async function sheetTitle(db: DB, sheetId: string) {
  const [row] = await db
    .select({ name: schema.disciplines.name, epoch: gradeSheets.epoch, classCode: schema.classGroups.code })
    .from(gradeSheets)
    .innerJoin(offerings, eq(offerings.id, gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, offerings.disciplineId))
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, offerings.classGroupId))
    .where(eq(gradeSheets.id, sheetId));
  return row;
}

export async function submitSheet(viewer: Viewer, sheetId: string) {
  const db = await getDb();
  const { sheet, offeringId, lecturerUserId, courseId, facultyId } = await loadSheet(db, viewer, sheetId);
  assertLecturerOwns(viewer, lecturerUserId);
  if (sheet.status !== "rascunho" && sheet.status !== "devolvida") {
    throw new WorkflowError("Só é possível submeter pautas em lançamento ou devolvidas.");
  }
  const { rules } = await resolveScheme(db, viewer.tenantId, offeringId);
  const enrolled = await rosterIds(db, viewer.tenantId, sheet, offeringId);
  const { pending, total } = await recompute(db, viewer.tenantId, sheetId, offeringId, rules, sheet.epoch);
  if (total < enrolled.size || pending > 0) {
    throw new WorkflowError("Lance as notas de todos os estudantes antes de submeter a pauta.");
  }
  await assertPautaFeesPaid(db, viewer.tenantId, sheet);

  await transition(db, viewer, sheetId, "submissao", {
    status: "submetida",
    submittedBy: viewer.userId,
    submittedAt: new Date(),
    returnReason: null,
  });

  const t = await sheetTitle(db, sheetId);
  const reviewers = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.tenantId, viewer.tenantId),
        eq(schema.users.status, "activo"),
        // Reviewers by role, plus anyone granted the permission individually…
        or(inArray(schema.users.role, [...REVIEWERS]), sql`${schema.users.grants} @> '["pautas.validar"]'::jsonb`),
        // …whose âmbito covers this course.
        or(
          and(isNull(schema.users.scopeFacultyId), isNull(schema.users.scopeCourseId)),
          eq(schema.users.scopeCourseId, courseId),
          eq(schema.users.scopeFacultyId, facultyId),
        ),
      ),
    );
  if (reviewers.length && t) {
    await db.insert(schema.notifications).values(
      reviewers.map((r) => ({
        tenantId: viewer.tenantId,
        userId: r.id,
        kind: "notas" as const,
        title: "Pauta para validação",
        body: `${t.name} (${t.classCode}) — ${EPOCH_LABEL[t.epoch]} foi submetida por ${viewer.fullName}.`,
        href: `/academico/pautas/${sheetId}`,
      })),
    );
  }
}

export async function validateSheet(viewer: Viewer, sheetId: string) {
  if (!can(viewer, "pautas.validar")) throw new WorkflowError("Sem permissão para validar pautas.");
  const db = await getDb();
  const { sheet, offeringId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.status !== "submetida") throw new WorkflowError("Só é possível validar pautas submetidas.");
  const scheme = await resolveScheme(db, viewer.tenantId, offeringId);
  const { pending } = await recompute(db, viewer.tenantId, sheetId, offeringId, scheme.rules, sheet.epoch);
  if (pending > 0) throw new WorkflowError("A pauta tem notas por lançar.");
  await assertPautaFeesPaid(db, viewer.tenantId, sheet);
  await transition(db, viewer, sheetId, "validacao", {
    status: "validada",
    validatedBy: viewer.userId,
    validatedAt: new Date(),
    gradingSchemeId: scheme.id,
    rulesSnapshot: { name: scheme.name, rules: scheme.rules },
  });
}

export async function returnSheet(viewer: Viewer, sheetId: string, reason: string) {
  if (!can(viewer, "pautas.validar")) throw new WorkflowError("Sem permissão para devolver pautas.");
  if (!reason.trim()) throw new WorkflowError("Indique o motivo da devolução ao docente.");
  const db = await getDb();
  const { sheet, lecturerUserId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.status !== "submetida" && sheet.status !== "validada") {
    throw new WorkflowError("Só é possível devolver pautas submetidas ou validadas.");
  }
  await transition(
    db,
    viewer,
    sheetId,
    "devolucao",
    { status: "devolvida", returnReason: reason.trim(), validatedBy: null, validatedAt: null, rulesSnapshot: null },
    reason.trim(),
  );
  const t = await sheetTitle(db, sheetId);
  if (lecturerUserId && t) {
    await db.insert(schema.notifications).values({
      tenantId: viewer.tenantId,
      userId: lecturerUserId,
      kind: "notas",
      title: "Pauta devolvida para correcção",
      body: `${t.name} (${t.classCode}): ${reason.trim()}`,
      href: `/docente/pautas/${sheetId}`,
    });
  }
}

export async function publishSheet(viewer: Viewer, sheetId: string) {
  if (!can(viewer, "pautas.publicar")) throw new WorkflowError("Sem permissão para publicar pautas.");
  const db = await getDb();
  const { sheet, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.status !== "validada") throw new WorkflowError("Só é possível publicar pautas validadas.");
  await transition(db, viewer, sheetId, "publicacao", {
    status: "publicada",
    publishedBy: viewer.userId,
    publishedAt: new Date(),
  });

  const t = await sheetTitle(db, sheetId);
  const recipients = await db
    .select({ userId: schema.students.userId })
    .from(grades)
    .innerJoin(schema.students, eq(schema.students.id, grades.studentId))
    .where(and(eq(grades.tenantId, viewer.tenantId), eq(grades.gradeSheetId, sheetId)));
  if (recipients.length && t) {
    await db.insert(schema.notifications).values(
      recipients.map((r) => ({
        tenantId: viewer.tenantId,
        userId: r.userId,
        kind: "notas" as const,
        title: `Notas publicadas: ${t.name}`,
        body: `A pauta de ${t.name} — ${EPOCH_LABEL[t.epoch].toLowerCase()} já está disponível.`,
        href: `/estudante/notas`,
      })),
    );
  }
  // Whoever didn't pass and is already taking what requires this disciplina: the Secretaria decides.
  await notifyLostPrecedences(db, viewer.tenantId, sheetId);
}

/* ───────────── Read models for lecturer and reviewer screens ───────────── */

export async function getSheetDetail(viewer: Viewer, sheetId: string) {
  const db = await getDb();
  const { sheet, offeringId, lecturerUserId, courseId } = await loadSheet(db, viewer, sheetId);
  const ownsIt = viewer.role === "lecturer" && viewer.userId === lecturerUserId;
  if (!ownsIt) {
    // Reviewers (by role or by an individual grant), inside their âmbito.
    if (!canAny(viewer, ["pautas.validar", "pautas.publicar"])) {
      throw new WorkflowError(viewer.role === "lecturer" ? "Esta pauta pertence a outro docente." : "Sem permissão.");
    }
    await assertSheetInScope(db, viewer, courseId);
  }

  const [meta] = await db
    .select({
      discipline: schema.disciplines.name,
      disciplineCode: schema.disciplines.code,
      classCode: schema.classGroups.code,
      semester: schema.semesters.label,
      year: schema.academicYears.label,
      course: schema.courses.name,
      lecturer: schema.users.fullName,
    })
    .from(offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, offerings.disciplineId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.disciplines.courseId))
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, offerings.classGroupId))
    .innerJoin(schema.semesters, eq(schema.semesters.id, offerings.semesterId))
    .innerJoin(schema.academicYears, eq(schema.academicYears.id, schema.semesters.academicYearId))
    .leftJoin(lecturers, eq(lecturers.id, offerings.lecturerId))
    .leftJoin(schema.users, eq(schema.users.id, lecturers.userId))
    .where(eq(offerings.id, offeringId));

  const roster = await db
    .select({
      studentId: schema.students.id,
      number: schema.students.studentNumber,
      name: schema.users.fullName,
      grade: grades,
    })
    .from(schema.offeringEnrollments)
    .innerJoin(schema.students, eq(schema.students.id, schema.offeringEnrollments.studentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .leftJoin(
      grades,
      and(eq(grades.studentId, schema.students.id), eq(grades.gradeSheetId, sheetId)),
    )
    .where(
      and(
        eq(schema.offeringEnrollments.tenantId, viewer.tenantId),
        eq(schema.offeringEnrollments.offeringId, offeringId),
        // A resit lists only the students admitted to it.
        sheet.epoch === "normal" ? undefined : isNotNull(grades.id),
      ),
    )
    .orderBy(asc(schema.users.fullName));

  const actor = schema.users;
  const audit = await db
    .select({ entry: gradeAuditLog, actor: actor.fullName, student: schema.students.studentNumber })
    .from(gradeAuditLog)
    .innerJoin(actor, eq(actor.id, gradeAuditLog.actorUserId))
    .leftJoin(grades, eq(grades.id, gradeAuditLog.gradeId))
    .leftJoin(schema.students, eq(schema.students.id, grades.studentId))
    .where(and(eq(gradeAuditLog.tenantId, viewer.tenantId), eq(gradeAuditLog.gradeSheetId, sheetId)))
    .orderBy(desc(gradeAuditLog.createdAt))
    .limit(200);

  const scheme = await sheetScheme(db, viewer.tenantId, offeringId, sheet);
  // Until validation, exclusions follow the attendance as it stands; after it, the pauta keeps what was validated.
  const live = sheet.status === "rascunho" || sheet.status === "devolvida" || sheet.status === "submetida";
  const exclusions = sheet.epoch !== "normal" ? NO_EXCLUSIONS : live ? await absenceExclusions(db, viewer.tenantId, offeringId) : null;
  // Below the minimum, but admitted to the exam by the Secretaria (shown while it still decides the pauta).
  const admitted = sheet.epoch === "normal" && live ? await admittedDespiteAbsences(db, viewer.tenantId, [offeringId]) : new Set<string>();
  const rosterWithAttendance = roster.map((r) => {
    const ex = exclusions?.get(r.studentId);
    return {
      ...r,
      excludedForAbsence: exclusions ? Boolean(ex) : Boolean(r.grade?.excludedForAbsence),
      attendanceRate: ex?.rate ?? null,
      admittedDespiteAbsences: admitted.has(`${offeringId}:${r.studentId}`),
    };
  });
  // A resit's fee: where each student's stands, and who withdrew (pautas opened without a fee have none).
  const resitFees = sheet.epoch !== "normal" ? await recursoFeesOf(db, viewer.tenantId, sheetId) : null;
  // For the Secretaria, while the disciplina is being taken: who is on it without its precedences.
  const withoutPrecedence =
    sheet.epoch === "normal" && sheet.status !== "publicada" && !ownsIt
      ? await pautaPrecedenceGaps(db, viewer.tenantId, offeringId, rosterWithAttendance.map((r) => r.studentId))
      : new Map<string, Required[]>();
  return { sheet, meta, roster: rosterWithAttendance, audit, scheme, resitFees, withoutPrecedence };
}

export async function listLecturerSheets(viewer: Viewer) {
  const db = await getDb();
  return db
    .select({
      sheetId: gradeSheets.id,
      status: gradeSheets.status,
      epoch: gradeSheets.epoch,
      returnReason: gradeSheets.returnReason,
      discipline: schema.disciplines.name,
      classCode: schema.classGroups.code,
      semester: schema.semesters.label,
    })
    .from(gradeSheets)
    .innerJoin(offerings, eq(offerings.id, gradeSheets.offeringId))
    .innerJoin(lecturers, eq(lecturers.id, offerings.lecturerId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, offerings.disciplineId))
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, offerings.classGroupId))
    .innerJoin(schema.semesters, eq(schema.semesters.id, offerings.semesterId))
    .where(and(eq(gradeSheets.tenantId, viewer.tenantId), eq(lecturers.userId, viewer.userId)))
    .orderBy(asc(schema.disciplines.name));
}

export async function listAllSheets(viewer: Viewer) {
  if (!canAny(viewer, ["pautas.validar", "pautas.publicar"])) throw new WorkflowError("Sem permissão.");
  const db = await getDb();
  return db
    .select({
      sheetId: gradeSheets.id,
      status: gradeSheets.status,
      epoch: gradeSheets.epoch,
      submittedAt: gradeSheets.submittedAt,
      publishedAt: gradeSheets.publishedAt,
      discipline: schema.disciplines.name,
      classCode: schema.classGroups.code,
      course: schema.courses.name,
      lecturer: schema.users.fullName,
    })
    .from(gradeSheets)
    .innerJoin(offerings, eq(offerings.id, gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, offerings.disciplineId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.disciplines.courseId))
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, offerings.classGroupId))
    .leftJoin(lecturers, eq(lecturers.id, offerings.lecturerId))
    .leftJoin(schema.users, eq(schema.users.id, lecturers.userId))
    .where(and(eq(gradeSheets.tenantId, viewer.tenantId), courseInScope(viewer, schema.courses.id)))
    .orderBy(desc(gradeSheets.submittedAt), asc(schema.disciplines.name));
}

/* ───────────── Recurso and época especial ───────────── */


export type ResitCandidate = {
  studentId: string;
  number: string;
  name: string;
  /** The result in force: the latest published epoch's. */
  result: GradeResult;
  final: number | null;
  epoch: Epoch;
};

/**
 * For a published época normal pauta: the recurso and época especial pautas
 * already opened, and who may sit each. Recurso: students who failed the
 * normal exam or missed it (not those excluded, exempted or passed).
 * Especial: anyone not yet passed after the latest published epoch, chosen by
 * the Secretaria (finalists, special statutes).
 */
export async function getResitOptions(viewer: Viewer, sheetId: string) {
  if (!canAny(viewer, ["pautas.validar", "pautas.publicar"])) throw new WorkflowError("Sem permissão.");
  const db = await getDb();
  const { sheet, offeringId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.epoch !== "normal" || sheet.status !== "publicada") return null;

  const sheets = await db
    .select({ id: gradeSheets.id, epoch: gradeSheets.epoch, status: gradeSheets.status })
    .from(gradeSheets)
    .where(and(eq(gradeSheets.tenantId, viewer.tenantId), eq(gradeSheets.offeringId, offeringId)));
  const rows = await db
    .select({
      studentId: grades.studentId,
      number: schema.students.studentNumber,
      name: schema.users.fullName,
      result: grades.result,
      final: grades.final,
      epoch: gradeSheets.epoch,
    })
    .from(grades)
    .innerJoin(gradeSheets, eq(gradeSheets.id, grades.gradeSheetId))
    .innerJoin(schema.students, eq(schema.students.id, grades.studentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(and(eq(gradeSheets.tenantId, viewer.tenantId), eq(gradeSheets.offeringId, offeringId), eq(gradeSheets.status, "publicada")))
    .orderBy(asc(schema.users.fullName));

  const latest = new Map<string, ResitCandidate>();
  for (const r of rows) {
    const prev = latest.get(r.studentId);
    if (!prev || EPOCH_RANK[r.epoch] > EPOCH_RANK[prev.epoch]) latest.set(r.studentId, r);
  }
  const onSheet = async (id: string | undefined) =>
    id
      ? new Set((await db.select({ id: grades.studentId }).from(grades).where(eq(grades.gradeSheetId, id))).map((g) => g.id))
      : new Set<string>();
  const recursoSheet = sheets.find((x) => x.epoch === "recurso") ?? null;
  const especialSheet = sheets.find((x) => x.epoch === "especial") ?? null;
  const [onRecurso, onEspecial] = await Promise.all([onSheet(recursoSheet?.id), onSheet(especialSheet?.id)]);

  const [recursoFee, especialFee] = await Promise.all([
    resitFeeCentsFor(db, viewer.tenantId, offeringId, "recurso"),
    resitFeeCentsFor(db, viewer.tenantId, offeringId, "especial"),
  ]);
  const normal = rows.filter((r) => r.epoch === "normal");
  const notPassed = [...latest.values()].filter((r) => !isPassing(r.result));
  // An exam of each resit already set in Horários: then opening doesn't ask for one.
  const exams = await db
    .select({ epoch: schema.examSessions.epoch, startsAt: schema.examSessions.startsAt })
    .from(schema.examSessions)
    .where(and(eq(schema.examSessions.offeringId, offeringId), eq(schema.examSessions.kind, "exame"), inArray(schema.examSessions.epoch, ["recurso", "especial"])))
    .orderBy(asc(schema.examSessions.startsAt));
  const examAt = (epoch: "recurso" | "especial") => exams.find((e) => e.epoch === epoch)?.startsAt ?? null;
  return {
    /** Whether the viewer may set the exam when opening (they keep the timetable). */
    canSetExam: can(viewer, "horarios.gerir"),
    recurso: {
      sheet: recursoSheet,
      admitted: recursoSheet
        ? normal.filter((r) => onRecurso.has(r.studentId))
        : normal.filter((r) => r.result === "reprovado" || r.result === "faltou"),
      /** The taxa de recurso each student is charged when it opens (0 = none). */
      feeCents: recursoFee,
      examAt: examAt("recurso"),
    },
    especial: {
      sheet: especialSheet,
      admitted: normal.filter((r) => onEspecial.has(r.studentId)).map((r) => latest.get(r.studentId)!),
      candidates: especialSheet ? [] : notPassed,
      /** Once opened, and while the docente is still entering it: those not yet passed who aren't on it. */
      addable: especialSheet && (especialSheet.status === "rascunho" || especialSheet.status === "devolvida") ? notPassed.filter((r) => !onEspecial.has(r.studentId)) : [],
      /** The fee each student admitted is charged (0 = none). */
      feeCents: especialFee,
      examAt: examAt("especial"),
    },
  };
}

/** Each admission checked; a WorkflowError naming every student whose reason or note is missing or wrong. */
function checkAdmissions(inputs: EspecialAdmissionInput[], names: Map<string, string>): EspecialAdmission[] {
  const out: EspecialAdmission[] = [];
  const problems: string[] = [];
  for (const input of inputs) {
    const parsed = parseEspecialAdmission(input);
    if ("error" in parsed) problems.push(`${names.get(input.studentId) ?? "Estudante"}: ${parsed.error}`);
    else out.push(parsed.value);
  }
  if (problems.length) throw new WorkflowError(`Indique o motivo de cada admissão. ${problems.join(" ")}`);
  return out;
}

const reasonLine = (a: EspecialAdmission) => `Motivo: ${ESPECIAL_REASONS[a.reason].label.toLowerCase()}.`;

/**
 * Open the recurso (everyone admitted) or época especial (the students
 * chosen) pauta of a published época normal pauta. The docente is told, and
 * so is each admitted student. Returns the new pauta's id.
 */
export async function openResitSheet(
  viewer: Viewer,
  normalSheetId: string,
  epoch: "recurso" | "especial",
  chosen: EspecialAdmissionInput[] = [],
  examInput: ResitExamInput | null = null,
) {
  if (!can(viewer, "pautas.validar")) throw new WorkflowError("Sem permissão para abrir pautas.");
  const options = await getResitOptions(viewer, normalSheetId);
  if (!options) throw new WorkflowError("A pauta da época normal tem de estar publicada.");
  if (options[epoch].sheet) throw new WorkflowError(`A pauta da ${EPOCH_LABEL[epoch].toLowerCase()} já foi aberta.`);
  if (examInput) {
    if (!options.canSetExam) throw new WorkflowError("Sem permissão para marcar exames: abra a pauta sem o exame, e marque-o em Horários quem gere os horários.");
    if (options[epoch].examAt) throw new WorkflowError(`O exame da ${EPOCH_LABEL[epoch].toLowerCase()} já está marcado em Horários.`);
  }
  let admitted: ResitCandidate[];
  let reasons = new Map<string, EspecialAdmission>();
  if (epoch === "recurso") {
    admitted = options.recurso.admitted;
  } else {
    const ids = new Set(chosen.map((c) => c.studentId));
    admitted = options.especial.candidates.filter((c) => ids.has(c.studentId));
    if (admitted.length !== ids.size) throw new WorkflowError("Só podem ir à época especial estudantes que ainda não tiveram aprovação.");
    if (admitted.length) {
      const names = new Map(admitted.map((a) => [a.studentId, a.name]));
      reasons = new Map(checkAdmissions(chosen, names).map((a) => [a.studentId, a]));
    }
  }
  if (!admitted.length) {
    throw new WorkflowError(epoch === "recurso" ? "Nenhum estudante reprovou ou faltou ao exame: não há recurso." : "Escolha os estudantes admitidos à época especial.");
  }

  const db = await getDb();
  const { offeringId, lecturerUserId } = await loadSheet(db, viewer, normalSheetId);
  const scheme = await resolveScheme(db, viewer.tenantId, offeringId);
  const normalGrades = new Map(
    (await db.select({ studentId: grades.studentId, continuous: grades.continuous }).from(grades).where(eq(grades.gradeSheetId, normalSheetId))).map((g) => [
      g.studentId,
      g.continuous,
    ]),
  );
  const t = await sheetTitle(db, normalSheetId);
  const label = EPOCH_LABEL[epoch].toLowerCase();
  const now = new Date();
  // The exam, checked like any in Horários before anything is written; set in the same transaction.
  const prepared = examInput
    ? await prepareExam(db, viewer, offeringId, { ...examInput, kind: "exame", epoch }, examInput.invigilators ?? [])
    : null;
  if (prepared && prepared.startsAt <= now) throw new TimetableError("Corrija os campos assinalados.", { date: "O exame tem de ser numa data futura." });

  const sheetId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(gradeSheets)
      .values({ tenantId: viewer.tenantId, offeringId, epoch, status: "rascunho", gradingSchemeId: scheme.id })
      .onConflictDoNothing()
      .returning({ id: gradeSheets.id });
    if (!created) throw new WorkflowError(`A pauta da ${label} já foi aberta.`);
    await tx.insert(grades).values(
      admitted.map((a) => ({
        tenantId: viewer.tenantId,
        gradeSheetId: created.id,
        studentId: a.studentId,
        continuous: normalGrades.get(a.studentId) ?? null,
        result: "pendente" as const,
      })),
    );
    if (reasons.size) {
      await tx.insert(schema.especialAdmissions).values(
        [...reasons.values()].map((a) => ({ tenantId: viewer.tenantId, gradeSheetId: created.id, studentId: a.studentId, reason: a.reason, note: a.note, grantedBy: viewer.userId })),
      );
    }
    // Before the fees: their due date follows the exam. The admitted students hear the date with their admission.
    const scheduled = prepared ? await writeExam(tx, viewer, prepared, null, { tellStudents: false }) : null;
    const examLine = scheduled ? ` Exame: ${scheduled.when}.` : "";
    const fees = await chargeResitFees(tx, {
      tenantId: viewer.tenantId,
      sheetId: created.id,
      offeringId,
      epoch,
      label: `${t?.name ?? "disciplina"} (${t?.classCode ?? ""})`,
      students: admitted.map((a) => ({ studentId: a.studentId, number: a.number })),
      now,
    });
    const exemptCount = [...fees.values()].filter(isExempt).length;
    const students = await tx
      .select({ id: schema.students.id, userId: schema.students.userId })
      .from(schema.students)
      .where(inArray(schema.students.id, admitted.map((a) => a.studentId)));
    await tx.insert(schema.notifications).values([
      ...students.map((st) => {
        const why = reasons.get(st.id);
        const fee = fees.get(st.id);
        return {
          tenantId: viewer.tenantId,
          userId: st.userId,
          kind: "notas" as const,
          title: `Admitido(a) à ${label}: ${t?.name ?? "disciplina"}`,
          body: `Pode fazer o exame da ${label} de ${t?.name ?? "disciplina"}.${why ? ` ${reasonLine(why)}` : ""}${examLine}${
            fee ? ` ${feeNotice(epoch, fee)}` : scheduled ? "" : " Consulte a data em Horário."
          }`,
          href: fee && !isExempt(fee) ? "/estudante/notas" : "/estudante/horario",
        };
      }),
      ...(lecturerUserId
        ? [
            {
              tenantId: viewer.tenantId,
              userId: lecturerUserId,
              kind: "notas" as const,
              title: `Pauta da ${label} aberta: ${t?.name ?? ""}`,
              body: `${admitted.length} ${admitted.length === 1 ? "estudante admitido" : "estudantes admitidos"} (turma ${t?.classCode ?? ""}).${examLine} Lance as notas do exame.`,
              href: `/docente/pautas/${created.id}`,
            },
          ]
        : []),
    ]);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "pauta.aberta",
        entityType: "pauta",
        entityId: created.id,
        summary: `Abriu a pauta da ${label} de ${t?.name ?? ""} (${t?.classCode ?? ""}) com ${admitted.length} ${admitted.length === 1 ? "estudante" : "estudantes"}${
          reasons.size ? ` (${reasonTally([...reasons.values()])})` : ""
        }${fees.size ? `; ${RESIT_FEE_NAME[epoch]} de ${formatKz(options[epoch].feeCents)} cada${exemptCount ? ` (${exemptCount} ${exemptCount === 1 ? "isento" : "isentos"} no registo)` : ""}` : ""}${
          scheduled ? `; exame a ${scheduled.when}` : ""
        }`,
        metadata: {
          epoch,
          students: admitted.map((a) => a.number),
          ...(fees.size ? { feeCents: options[epoch].feeCents } : {}),
          ...(reasons.size ? { reasons: Object.fromEntries(admitted.map((a) => [a.number, reasons.get(a.studentId)!.reason])) } : {}),
        },
      },
      tx,
    );
    return created.id;
  });
  return sheetId;
}

/** The exam typed when opening a resit: its kind (exame) and época are the pauta's. */
export type ResitExamInput = { date: string; time: string; duration: string; roomId: string; invigilators?: string[] };

/** The época normal pauta of an época especial (or recurso) pauta's offering. */
async function normalSheetOf(db: DB, tenantId: string, offeringId: string) {
  const [row] = await db
    .select({ id: gradeSheets.id })
    .from(gradeSheets)
    .where(and(eq(gradeSheets.tenantId, tenantId), eq(gradeSheets.offeringId, offeringId), eq(gradeSheets.epoch, "normal")));
  return row?.id ?? null;
}

/**
 * For the Secretaria, on an época especial pauta: why each student was
 * admitted (none for pautas opened before reasons were recorded), and while
 * the docente is still entering it, who else may be admitted.
 */
export async function getEspecialAdmissions(viewer: Viewer, sheetId: string) {
  if (!canAny(viewer, ["pautas.validar", "pautas.publicar"])) return null;
  const db = await getDb();
  const { sheet, offeringId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.epoch !== "especial") return null;
  const admissions = await db
    .select({
      studentId: schema.especialAdmissions.studentId,
      reason: schema.especialAdmissions.reason,
      note: schema.especialAdmissions.note,
      grantedAt: schema.especialAdmissions.grantedAt,
      grantedBy: schema.users.fullName,
    })
    .from(schema.especialAdmissions)
    .innerJoin(schema.users, eq(schema.users.id, schema.especialAdmissions.grantedBy))
    .where(
      and(
        eq(schema.especialAdmissions.tenantId, viewer.tenantId),
        eq(schema.especialAdmissions.gradeSheetId, sheetId),
        isNull(schema.especialAdmissions.removedAt),
      ),
    );
  const remover = sql<string>`(select u.full_name from users u where u.id = ${schema.especialAdmissions.removedBy})`;
  const removed = await db
    .select({
      studentId: schema.especialAdmissions.studentId,
      name: schema.users.fullName,
      number: schema.students.studentNumber,
      removalReason: schema.especialAdmissions.removalReason,
      removedAt: schema.especialAdmissions.removedAt,
      removedBy: remover,
    })
    .from(schema.especialAdmissions)
    .innerJoin(schema.students, eq(schema.students.id, schema.especialAdmissions.studentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(
      and(
        eq(schema.especialAdmissions.tenantId, viewer.tenantId),
        eq(schema.especialAdmissions.gradeSheetId, sheetId),
        isNotNull(schema.especialAdmissions.removedAt),
      ),
    )
    .orderBy(desc(schema.especialAdmissions.removedAt));
  const open = sheet.status === "rascunho" || sheet.status === "devolvida";
  const normalId = await normalSheetOf(db, viewer.tenantId, offeringId);
  const options = normalId && can(viewer, "pautas.validar") ? await getResitOptions(viewer, normalId) : null;
  const removable = open && can(viewer, "pautas.validar") ? await removableFrom(db, sheetId) : [];
  return {
    reasons: new Map(admissions.map((a) => [a.studentId, a])),
    addable: options?.especial.addable ?? [],
    /** Who may be taken off: no exam grade ever entered, and never the last one. */
    removable: removable.length > 1 ? removable.filter((r) => r.untouched) : [],
    removed: removed.map((r) => ({ ...r, removedAt: r.removedAt! })),
  };
}

/** The students on a pauta, and whether their line has never had an exam grade or absence entered. */
async function removableFrom(db: Pick<DB, "select">, sheetId: string) {
  return db
    .select({
      studentId: grades.studentId,
      name: schema.users.fullName,
      number: schema.students.studentNumber,
      untouched: sql<boolean>`(${grades.exam} is null and not ${grades.examAbsent} and not exists (select 1 from grade_audit_log l where l.grade_id = ${grades.id}))`,
    })
    .from(grades)
    .innerJoin(schema.students, eq(schema.students.id, grades.studentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(grades.gradeSheetId, sheetId))
    .orderBy(asc(schema.users.fullName));
}

/**
 * Take a student off an época especial pauta still being entered, with a
 * reason: only before any exam grade was entered for them, and never the
 * last one. The admission stays on record as removed; the student is told
 * why, the docente that they left. They may be admitted again later.
 */
export async function removeFromEspecial(viewer: Viewer, sheetId: string, studentId: string, reason: string) {
  if (!can(viewer, "pautas.validar")) throw new WorkflowError("Sem permissão para retirar estudantes.");
  const why = reason.replace(/\s+/g, " ").trim();
  if (why.length < 5) throw new WorkflowError("Indique o motivo (pelo menos 5 caracteres): o estudante é informado.");
  if (why.length > 300) throw new WorkflowError("O motivo tem no máximo 300 caracteres.");
  const db = await getDb();
  const { sheet, lecturerUserId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.epoch !== "especial") throw new WorkflowError("Só se retiram estudantes de uma pauta da época especial.");
  const t = await sheetTitle(db, sheetId);

  const who = await db.transaction(async (tx) => {
    const [locked] = await tx.select({ status: gradeSheets.status }).from(gradeSheets).where(eq(gradeSheets.id, sheetId)).for("update");
    if (locked.status !== "rascunho" && locked.status !== "devolvida") {
      throw new WorkflowError("A pauta já foi submetida: só se retiram estudantes enquanto o docente a está a lançar.");
    }
    const lines = await removableFrom(tx, sheetId);
    const line = lines.find((l) => l.studentId === studentId);
    if (!line) throw new WorkflowError("O estudante não está nesta pauta.");
    if (!line.untouched) throw new WorkflowError(`O docente já lançou o exame de ${line.name}: já não sai da pauta.`);
    if (lines.length === 1) throw new WorkflowError(`${line.name} é o único estudante da pauta: não pode ficar vazia.`);

    const released = await releaseEspecialFee(tx, viewer, sheetId, { id: studentId, name: line.name }, why, new Date()).catch((e) => {
      if (e instanceof RecursoFeeError) throw new WorkflowError(e.message);
      throw e;
    });
    const [grade] = await tx.delete(grades).where(and(eq(grades.gradeSheetId, sheetId), eq(grades.studentId, studentId))).returning({ id: grades.id });
    if (!grade) throw new WorkflowError("O estudante não está nesta pauta.");
    const feeLine = !released ? "" : released.fate === "anulada" ? ` A taxa ${released.reference} foi anulada.` : released.fate === "paga" ? ` A taxa ${released.reference}, já paga, não é devolvida: dirija-se à Tesouraria.` : "";
    await tx
      .update(schema.especialAdmissions)
      .set({ removedAt: new Date(), removedBy: viewer.userId, removalReason: why })
      .where(
        and(
          eq(schema.especialAdmissions.gradeSheetId, sheetId),
          eq(schema.especialAdmissions.studentId, studentId),
          isNull(schema.especialAdmissions.removedAt),
        ),
      );
    // In the pauta's history, which the docente reads too: who left, not why.
    await tx.insert(gradeAuditLog).values({
      tenantId: viewer.tenantId,
      gradeSheetId: sheetId,
      action: "remocao",
      field: "estudante",
      oldValue: line.number,
      actorUserId: viewer.userId,
    });
    const [student] = await tx.select({ userId: schema.students.userId }).from(schema.students).where(eq(schema.students.id, studentId));
    await tx.insert(schema.notifications).values([
      {
        tenantId: viewer.tenantId,
        userId: student.userId,
        kind: "notas" as const,
        title: `Já não está na época especial: ${t?.name ?? "disciplina"}`,
        body: `A Secretaria retirou-o(a) da pauta da época especial de ${t?.name ?? "disciplina"}. Motivo: ${why}${feeLine}`,
        href: "/estudante/horario",
      },
      ...(lecturerUserId
        ? [
            {
              tenantId: viewer.tenantId,
              userId: lecturerUserId,
              kind: "notas" as const,
              title: `Um estudante saiu da época especial: ${t?.name ?? ""}`,
              body: `${line.name} (${line.number}) foi retirado(a) da pauta da época especial (turma ${t?.classCode ?? ""}).`,
              href: `/docente/pautas/${sheetId}`,
            },
          ]
        : []),
    ]);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "pauta.especial_retirado",
        entityType: "pauta",
        entityId: sheetId,
        summary: `Retirou ${line.name} (${line.number}) da época especial de ${t?.name ?? ""} (${t?.classCode ?? ""}). Motivo: ${why}${feeLine}`,
        metadata: { student: line.number },
      },
      tx,
    );
    return line;
  });
  return who;
}

/**
 * Admit one more student to an época especial pauta already opened, while
 * the docente is still entering it, with the reason. The student and the
 * docente are told.
 */
export async function admitToEspecial(viewer: Viewer, sheetId: string, input: EspecialAdmissionInput) {
  if (!can(viewer, "pautas.validar")) throw new WorkflowError("Sem permissão para admitir estudantes.");
  const db = await getDb();
  const { sheet, offeringId, lecturerUserId, courseId } = await loadSheet(db, viewer, sheetId);
  await assertSheetInScope(db, viewer, courseId);
  if (sheet.epoch !== "especial") throw new WorkflowError("Só se admitem estudantes numa pauta da época especial.");
  if (sheet.status !== "rascunho" && sheet.status !== "devolvida") {
    throw new WorkflowError("A pauta já foi submetida: só se admitem estudantes enquanto o docente a está a lançar.");
  }
  const normalId = await normalSheetOf(db, viewer.tenantId, offeringId);
  const options = normalId ? await getResitOptions(viewer, normalId) : null;
  const candidate = options?.especial.addable.find((c) => c.studentId === input.studentId);
  if (!candidate) throw new WorkflowError("Só podem ir à época especial estudantes que ainda não tiveram aprovação e que ainda não estão na pauta.");
  const [admission] = checkAdmissions([input], new Map([[candidate.studentId, candidate.name]]));
  const [normalLine] = await db
    .select({ continuous: grades.continuous })
    .from(grades)
    .where(and(eq(grades.gradeSheetId, normalId!), eq(grades.studentId, candidate.studentId)));
  const t = await sheetTitle(db, sheetId);

  await db.transaction(async (tx) => {
    const [locked] = await tx.select({ status: gradeSheets.status }).from(gradeSheets).where(eq(gradeSheets.id, sheetId)).for("update");
    if (locked.status !== "rascunho" && locked.status !== "devolvida") throw new WorkflowError("A pauta já foi submetida entretanto.");
    const [line] = await tx
      .insert(grades)
      .values({ tenantId: viewer.tenantId, gradeSheetId: sheetId, studentId: candidate.studentId, continuous: normalLine?.continuous ?? null, result: "pendente" })
      .onConflictDoNothing()
      .returning({ id: grades.id });
    if (!line) throw new WorkflowError(`${candidate.name} já está na pauta.`);
    await tx.insert(schema.especialAdmissions).values({ tenantId: viewer.tenantId, gradeSheetId: sheetId, ...admission, grantedBy: viewer.userId });
    const fee = (
      await chargeResitFees(tx, {
        tenantId: viewer.tenantId,
        sheetId,
        offeringId,
        epoch: "especial",
        label: `${t?.name ?? "disciplina"} (${t?.classCode ?? ""})`,
        students: [{ studentId: candidate.studentId, number: candidate.number }],
        now: new Date(),
      })
    ).get(candidate.studentId);
    const [student] = await tx.select({ userId: schema.students.userId }).from(schema.students).where(eq(schema.students.id, candidate.studentId));
    await tx.insert(schema.notifications).values([
      {
        tenantId: viewer.tenantId,
        userId: student.userId,
        kind: "notas" as const,
        title: `Admitido(a) à época especial: ${t?.name ?? "disciplina"}`,
        body: `Pode fazer o exame da época especial de ${t?.name ?? "disciplina"}. ${reasonLine(admission)} ${fee ? feeNotice("especial", fee) : "Consulte a data em Horário."}`,
        href: fee && !isExempt(fee) ? "/estudante/notas" : "/estudante/horario",
      },
      ...(lecturerUserId
        ? [
            {
              tenantId: viewer.tenantId,
              userId: lecturerUserId,
              kind: "notas" as const,
              title: `Mais um estudante na época especial: ${t?.name ?? ""}`,
              body: `${candidate.name} (${candidate.number}) foi admitido(a) à pauta da época especial (turma ${t?.classCode ?? ""}). Lance a nota do exame.`,
              href: `/docente/pautas/${sheetId}`,
            },
          ]
        : []),
    ]);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "pauta.especial_admitido",
        entityType: "pauta",
        entityId: sheetId,
        summary: `Admitiu ${candidate.name} (${candidate.number}) à época especial de ${t?.name ?? ""} (${t?.classCode ?? ""}): ${ESPECIAL_REASONS[admission.reason].label.toLowerCase()}${
          feeAuditNote(fee)
        }`,
        metadata: { student: candidate.number, reason: admission.reason },
      },
      tx,
    );
  });
  return candidate;
}
