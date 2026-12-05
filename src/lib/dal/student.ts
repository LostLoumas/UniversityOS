import "server-only";
import { cache } from "react";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { DEFAULT_RULES, EPOCH_RANK, isPassing, type GradeResult } from "@/lib/grading";
import { daysUntil, todayInLuanda } from "@/lib/locale";
import { rulesFromScheme, sheetScheme } from "./rules";
import { examClashes, lessonClashes, sitsExam } from "./clashes";
import { applyFeeRules } from "./fees";

/**
 * Student-facing read models. Every query is scoped by the viewer's tenant and
 * student record. Grade queries only ever join pautas with status 'publicada'.
 */

const s = schema;
const PUBLISHED = eq(s.gradeSheets.status, "publicada");

export const getStudentProfile = cache(async (viewer: Viewer) => {
  const db = await getDb();
  const [row] = await db
    .select({
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      yearOfStudy: s.students.currentYearOfStudy,
      regime: s.students.regime,
      status: s.students.status,
      admissionYear: s.students.admissionYear,
      courseId: s.courses.id,
      course: s.courses.name,
      degree: s.courses.degree,
      durationYears: s.courses.durationYears,
      faculty: s.faculties.name,
      department: s.departments.name,
      classCode: s.classGroups.code,
      classGroupId: s.classGroups.id,
      shift: s.classGroups.shift,
      user: {
        fullName: s.users.fullName,
        email: s.users.email,
        phone: s.users.phone,
        biNumber: s.users.biNumber,
        birthDate: s.users.birthDate,
        province: s.users.province,
        municipality: s.users.municipality,
        neighbourhood: s.users.neighbourhood,
        street: s.users.street,
      },
      institution: {
        name: s.institutions.name,
        shortName: s.institutions.shortName,
        settings: s.institutions.settings,
      },
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.institutions, eq(s.institutions.id, s.students.tenantId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.tenantId, viewer.tenantId), eq(s.students.userId, viewer.userId)));
  if (!row) throw new Error("Perfil de estudante não encontrado.");

  const [period] = await db
    .select({
      semesterId: s.semesters.id,
      semester: s.semesters.label,
      semesterNumber: s.semesters.number,
      academicYearId: s.academicYears.id,
      academicYear: s.academicYears.label,
    })
    .from(s.semesters)
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.semesters.tenantId, viewer.tenantId), eq(s.semesters.isCurrent, true)))
    .limit(1);

  return { ...row, period: period ?? null };
});

/** The regulation that applies to the student's course (for display). */
export const getCourseRules = cache(async (viewer: Viewer) => {
  const profile = await getStudentProfile(viewer);
  const db = await getDb();
  const [course] = await db
    .select({ schemeId: s.courses.gradingSchemeId })
    .from(s.courses)
    .where(and(eq(s.courses.id, profile.courseId), eq(s.courses.tenantId, viewer.tenantId)));
  const [scheme] = await db
    .select()
    .from(s.gradingSchemes)
    .where(
      and(
        eq(s.gradingSchemes.tenantId, viewer.tenantId),
        course?.schemeId ? eq(s.gradingSchemes.id, course.schemeId) : eq(s.gradingSchemes.isDefault, true),
      ),
    )
    .limit(1);
  return scheme ? rulesFromScheme(scheme) : DEFAULT_RULES;
});

export type PublishedGrade = {
  offeringId: string;
  disciplineCode: string;
  discipline: string;
  credits: number;
  yearOfStudy: number;
  semesterNumber: number;
  semesterLabel: string;
  academicYear: string;
  academicYearStart: string;
  isCurrentSemester: boolean;
  epoch: "normal" | "recurso" | "especial";
  continuous: number | null;
  exam: number | null;
  examAbsent: boolean;
  excludedForAbsence: boolean;
  final: number | null;
  result: GradeResult;
  publishedAt: Date | null;
};

/**
 * All published grades for the student. When a discipline has both a normal
 * and a recurso (or época especial) pauta published, the later epoch is the one in force.
 */
export const getPublishedGrades = cache(async (viewer: Viewer): Promise<PublishedGrade[]> => {
  const { studentId } = await getStudentProfile(viewer);
  return publishedGradesOf(await getDb(), viewer.tenantId, studentId);
});

/** The same, for any student: staff screens and issued documents. Callers check access. */
export async function publishedGradesOf(db: DB, tenantId: string, studentId: string): Promise<PublishedGrade[]> {
  const rows = await db
    .select({
      offeringId: s.offerings.id,
      disciplineCode: s.disciplines.code,
      discipline: s.disciplines.name,
      credits: s.disciplines.credits,
      yearOfStudy: s.disciplines.yearOfStudy,
      semesterNumber: s.semesters.number,
      semesterLabel: s.semesters.label,
      academicYear: s.academicYears.label,
      academicYearStart: s.academicYears.startsOn,
      isCurrentSemester: s.semesters.isCurrent,
      epoch: s.gradeSheets.epoch,
      continuous: s.grades.continuous,
      exam: s.grades.exam,
      examAbsent: s.grades.examAbsent,
      excludedForAbsence: s.grades.excludedForAbsence,
      final: s.grades.final,
      result: s.grades.result,
      publishedAt: s.gradeSheets.publishedAt,
    })
    .from(s.grades)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(and(eq(s.grades.tenantId, tenantId), eq(s.grades.studentId, studentId), PUBLISHED))
    .orderBy(desc(s.academicYears.startsOn), desc(s.semesters.number), asc(s.disciplines.name));

  const byOffering = new Map<string, PublishedGrade>();
  for (const r of rows) {
    const prev = byOffering.get(r.offeringId);
    if (!prev || EPOCH_RANK[r.epoch] > EPOCH_RANK[prev.epoch]) byOffering.set(r.offeringId, r);
  }
  return [...byOffering.values()];
}

export async function getAcademicProgress(viewer: Viewer) {
  const profile = await getStudentProfile(viewer);
  const grades = await getPublishedGrades(viewer);
  const db = await getDb();
  const plan = await db
    .select({
      year: s.disciplines.yearOfStudy,
      credits: sql<number>`coalesce(sum(${s.disciplines.credits}), 0)::int`,
    })
    .from(s.disciplines)
    .where(and(eq(s.disciplines.tenantId, viewer.tenantId), eq(s.disciplines.courseId, profile.courseId)))
    .groupBy(s.disciplines.yearOfStudy);
  const totalCredits = plan.reduce((sum, p) => sum + p.credits, 0);
  const planCredits = new Map(plan.map((p) => [p.year, p.credits]));

  const passed = grades.filter((g) => isPassing(g.result));
  const failed = grades.filter((g) => g.result === "reprovado" || g.result === "excluido" || g.result === "faltou");
  const earnedCredits = passed.reduce((sum, g) => sum + g.credits, 0);
  const weighted = passed.filter((g) => g.final !== null);
  const creditSum = weighted.reduce((sum, g) => sum + g.credits, 0);
  const average = creditSum
    ? weighted.reduce((sum, g) => sum + (g.final ?? 0) * g.credits, 0) / creditSum
    : null;

  const byYear = new Map<number, { passed: number; failed: number; credits: number; planned: number }>();
  for (const g of grades) {
    const y = byYear.get(g.yearOfStudy) ?? {
      passed: 0,
      failed: 0,
      credits: 0,
      planned: planCredits.get(g.yearOfStudy) ?? 0,
    };
    if (isPassing(g.result)) {
      y.passed++;
      y.credits += g.credits;
    } else if (g.result !== "pendente") y.failed++;
    byYear.set(g.yearOfStudy, y);
  }

  return {
    average,
    earnedCredits,
    totalCredits,
    passedCount: passed.length,
    failedCount: failed.length,
    failed,
    byYear: [...byYear.entries()].sort((a, b) => a[0] - b[0]),
  };
}

/** Current-semester disciplines with published results where available. */
export async function getCurrentSemesterOverview(viewer: Viewer) {
  const profile = await getStudentProfile(viewer);
  const db = await getDb();
  if (!profile.period) return [];
  const offerings = await db
    .select({
      offeringId: s.offerings.id,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      credits: s.disciplines.credits,
    })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.studentId, profile.studentId),
        eq(s.offerings.semesterId, profile.period.semesterId),
      ),
    )
    .orderBy(asc(s.disciplines.name));
  const published = new Map((await getPublishedGrades(viewer)).map((g) => [g.offeringId, g]));
  return offerings.map((o) => ({ ...o, grade: published.get(o.offeringId) ?? null }));
}

/** Published pautas of the disciplines the student is enrolled in. */
export async function listPublishedPautas(viewer: Viewer) {
  const { studentId } = await getStudentProfile(viewer);
  const db = await getDb();
  return db
    .select({
      sheetId: s.gradeSheets.id,
      epoch: s.gradeSheets.epoch,
      publishedAt: s.gradeSheets.publishedAt,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      classCode: s.classGroups.code,
      semester: s.semesters.label,
      academicYear: s.academicYears.label,
    })
    .from(s.offeringEnrollments)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.offeringId, s.offeringEnrollments.offeringId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.studentId, studentId),
        PUBLISHED,
      ),
    )
    .orderBy(desc(s.gradeSheets.publishedAt));
}

/**
 * A published pauta as the student may see it. Classmates are shown according
 * to the institution's `pautaVisibility` setting.
 */
export async function getPublishedPauta(viewer: Viewer, sheetId: string) {
  const profile = await getStudentProfile(viewer);
  const list = await listPublishedPautas(viewer);
  const header = list.find((p) => p.sheetId === sheetId);
  if (!header) return null;

  const db = await getDb();
  const [sheet] = await db
    .select({
      offeringId: s.gradeSheets.offeringId,
      status: s.gradeSheets.status,
      gradingSchemeId: s.gradeSheets.gradingSchemeId,
      rulesSnapshot: s.gradeSheets.rulesSnapshot,
    })
    .from(s.gradeSheets)
    .where(and(eq(s.gradeSheets.id, sheetId), eq(s.gradeSheets.tenantId, viewer.tenantId), PUBLISHED));
  const scheme = await sheetScheme(db, viewer.tenantId, sheet.offeringId, sheet);

  const visibility = profile.institution.settings.pautaVisibility;
  const rows = await db
    .select({
      studentId: s.students.id,
      number: s.students.studentNumber,
      name: s.users.fullName,
      continuous: s.grades.continuous,
      exam: s.grades.exam,
      examAbsent: s.grades.examAbsent,
      excludedForAbsence: s.grades.excludedForAbsence,
      final: s.grades.final,
      result: s.grades.result,
    })
    .from(s.grades)
    .innerJoin(s.students, eq(s.students.id, s.grades.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(
      and(
        eq(s.grades.tenantId, viewer.tenantId),
        eq(s.grades.gradeSheetId, sheetId),
        visibility === "apenas_proprio" ? eq(s.grades.studentId, profile.studentId) : undefined,
      ),
    )
    .orderBy(asc(s.students.studentNumber));

  return {
    header,
    rules: scheme.rules,
    rulesFrozen: scheme.frozen,
    visibility,
    rows: rows.map((r) => ({
      ...r,
      isSelf: r.studentId === profile.studentId,
      name: visibility === "nome" || r.studentId === profile.studentId ? r.name : null,
    })),
  };
}

/**
 * The student's tests to come (those they sit: a recurso only if admitted to
 * it), each with the others it overlaps, e.g. one of a disciplina taken with
 * another turma.
 */
export async function getUpcomingExams(viewer: Viewer, limit = 5) {
  const { studentId } = await getStudentProfile(viewer);
  const db = await getDb();
  const rows = await db
    .select({
      id: s.examSessions.id,
      kind: s.examSessions.kind,
      startsAt: s.examSessions.startsAt,
      room: s.rooms.name,
      epoch: s.examSessions.epoch,
      durationMinutes: s.examSessions.durationMinutes,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
    })
    .from(s.examSessions)
    .innerJoin(s.offeringEnrollments, eq(s.offeringEnrollments.offeringId, s.examSessions.offeringId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.examSessions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.examSessions.roomId))
    .where(
      and(
        eq(s.examSessions.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.studentId, studentId),
        gte(s.examSessions.startsAt, new Date()),
        sitsExam(s.examSessions, studentId),
      ),
    )
    .orderBy(asc(s.examSessions.startsAt));
  // Clashes over all of them, so the last one shown still knows of the next.
  const clashes = examClashes(rows);
  return rows.slice(0, limit).map((e) => ({ ...e, clashesWith: (clashes.get(e.id) ?? []).map((x) => x.discipline) }));
}

export async function getTimetable(viewer: Viewer) {
  const profile = await getStudentProfile(viewer);
  if (!profile.period) return [];
  const db = await getDb();
  const rows = await db
    .select({
      id: s.scheduleEntries.id,
      weekday: s.scheduleEntries.weekday,
      startsAt: s.scheduleEntries.startsAt,
      endsAt: s.scheduleEntries.endsAt,
      room: s.rooms.name,
      kind: s.scheduleEntries.kind,
      offeringId: s.scheduleEntries.offeringId,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      classGroupId: s.offerings.classGroupId,
      lecturer: s.users.fullName,
    })
    .from(s.scheduleEntries)
    .innerJoin(s.offeringEnrollments, eq(s.offeringEnrollments.offeringId, s.scheduleEntries.offeringId))
    .leftJoin(s.rooms, eq(s.rooms.id, s.scheduleEntries.roomId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.scheduleEntries.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .leftJoin(s.users, eq(s.users.id, s.lecturers.userId))
    .where(
      and(
        eq(s.scheduleEntries.tenantId, viewer.tenantId),
        eq(s.offeringEnrollments.studentId, profile.studentId),
        eq(s.offerings.semesterId, profile.period.semesterId),
      ),
    )
    .orderBy(asc(s.scheduleEntries.weekday), asc(s.scheduleEntries.startsAt));
  // Lessons of a disciplina taken with another turma may fall on the student's own.
  const clashes = lessonClashes(rows.map((r) => ({ ...r, startsAt: r.startsAt.slice(0, 5), endsAt: r.endsAt.slice(0, 5) })));
  return rows.map((r) => ({
    ...r,
    otherTurma: r.classGroupId !== profile.classGroupId ? r.classCode : null,
    clashesWith: (clashes.get(r.id) ?? []).map((x) => x.discipline),
  }));
}

/* ───────────── Finance ───────────── */

/**
 * Bring this student's account up to date (payment reminders, late fees)
 * before showing it. Once per request; idempotent.
 */
export const applyStudentFeeRules = cache(async (viewer: Viewer) => {
  if (viewer.role !== "student") return;
  const { studentId } = await getStudentProfile(viewer);
  await applyFeeRules(viewer.tenantId, { studentId });
});

export async function getFinance(viewer: Viewer) {
  const { studentId } = await getStudentProfile(viewer);
  await applyStudentFeeRules(viewer);
  const db = await getDb();
  const invoiceRows = await db
    .select({
      invoice: s.invoices,
      paidCents: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number),
    })
    .from(s.invoices)
    // Reversed payments don't count towards what has been paid.
    .leftJoin(s.payments, and(eq(s.payments.invoiceId, s.invoices.id), eq(s.payments.status, "valida")))
    .where(and(eq(s.invoices.tenantId, viewer.tenantId), eq(s.invoices.studentId, studentId)))
    .groupBy(s.invoices.id)
    .orderBy(asc(s.invoices.dueDate));

  const today = todayInLuanda();
  const invoices = invoiceRows
    .filter((r) => r.invoice.status !== "anulada")
    .map(({ invoice, paidCents }) => {
      const outstanding = Math.max(invoice.amountCents - paidCents, 0);
      const overdue = outstanding > 0 && invoice.dueDate < today;
      return { ...invoice, paidCents, outstanding, overdue, daysToDue: daysUntil(invoice.dueDate) };
    });

  const payments = await db
    .select({ payment: s.payments, description: s.invoices.description })
    .from(s.payments)
    .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
    .where(and(eq(s.payments.tenantId, viewer.tenantId), eq(s.payments.studentId, studentId)))
    .orderBy(desc(s.payments.paidAt));

  // Where to pay: the Tesouraria is at the university's address.
  const [institution] = await db
    .select({
      phone: s.institutions.phone,
      address: s.institutions.address,
      municipality: s.institutions.municipality,
      settings: s.institutions.settings,
    })
    .from(s.institutions)
    .where(eq(s.institutions.id, viewer.tenantId));

  const open = invoices.filter((i) => i.outstanding > 0);
  return {
    invoices,
    payments,
    open,
    institution,
    outstandingTotal: open.reduce((sum, i) => sum + i.outstanding, 0),
    overdueTotal: open.filter((i) => i.overdue).reduce((sum, i) => sum + i.outstanding, 0),
    nextDue: open.find((i) => !i.overdue) ?? null,
    paidTotal: payments.filter((p) => p.payment.status === "valida").reduce((sum, p) => sum + p.payment.amountCents, 0),
  };
}

export async function getReceipt(viewer: Viewer, paymentId: string) {
  const profile = await getStudentProfile(viewer);
  const db = await getDb();
  const [row] = await db
    .select({ payment: s.payments, invoice: s.invoices, institution: s.institutions })
    .from(s.payments)
    .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
    .innerJoin(s.institutions, eq(s.institutions.id, s.payments.tenantId))
    .where(
      and(
        eq(s.payments.id, paymentId),
        eq(s.payments.tenantId, viewer.tenantId),
        eq(s.payments.studentId, profile.studentId),
      ),
    );
  return row ? { ...row, profile } : null;
}

/* ───────────── Notifications & documents ───────────── */

export async function getNotifications(viewer: Viewer, limit = 50) {
  const db = await getDb();
  return db
    .select()
    .from(s.notifications)
    .where(and(eq(s.notifications.tenantId, viewer.tenantId), eq(s.notifications.userId, viewer.userId)))
    .orderBy(desc(s.notifications.createdAt))
    .limit(limit);
}

export async function countUnread(viewer: Viewer) {
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.notifications)
    .where(
      and(
        eq(s.notifications.tenantId, viewer.tenantId),
        eq(s.notifications.userId, viewer.userId),
        isNull(s.notifications.readAt),
      ),
    );
  return n;
}

export async function markNotificationsRead(viewer: Viewer, ids?: string[]) {
  const db = await getDb();
  await db
    .update(s.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(s.notifications.tenantId, viewer.tenantId),
        eq(s.notifications.userId, viewer.userId),
        isNull(s.notifications.readAt),
        ids?.length ? inArray(s.notifications.id, ids) : undefined,
      ),
    );
}
