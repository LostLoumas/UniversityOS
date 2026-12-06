import "server-only";
import { and, asc, count, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { isPassing } from "@/lib/grading";
import { can } from "@/lib/permissions";
import { progressionRule, suggestProgression, type ProgressionRule, type Standing, type Suggestion } from "@/lib/progression";
import type { Regime } from "@/lib/registration";
import { getCurrentAcademicYear } from "./registration";
import { courseInScope } from "./scope";
import { renewEnrolment, StudentRecordError } from "./student-records";

/**
 * Renewing the matrículas of a whole turma at the start of an academic year.
 * Students are those with an active matrícula and no enrolment in the current
 * academic year, grouped by the turma they were last in. Each gets a suggested
 * year from the disciplinas they still owe (see `src/lib/progression.ts`);
 * the Secretaria reviews, changes what it needs, and confirms. Each renewal
 * is the same as on the student's page: one enrolment, the turma's
 * disciplinas, that year's charges, logged and notified.
 */

function assertRegistrar(viewer: Viewer) {
  if (!can(viewer, "estudantes.registar")) throw new StudentRecordError("Só a secretaria académica renova matrículas.");
}

/** Active matrícula, no enrolment this academic year, inside the viewer's âmbito. */
function toRenew(viewer: Viewer, academicYearId: string) {
  return and(
    eq(s.students.tenantId, viewer.tenantId),
    courseInScope(viewer, s.students.courseId),
    inArray(s.students.status, ["matriculado", "inscrito"]),
    sql`not exists (select 1 from ${s.enrollments} e where e.student_id = ${s.students.id} and e.academic_year_id = ${academicYearId})`,
  );
}

/** The turmas (of an earlier year) whose students still have to renew, with how many. */
export async function listRenewalGroups(viewer: Viewer) {
  assertRegistrar(viewer);
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) return { academicYear: null, groups: [] };
  const rows = await db
    .select({
      classGroupId: s.students.classGroupId,
      courseId: s.students.courseId,
      course: s.courses.name,
      code: s.classGroups.code,
      yearOfStudy: s.classGroups.yearOfStudy,
      groupYear: s.academicYears.label,
      students: count(),
    })
    .from(s.students)
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .leftJoin(s.academicYears, eq(s.academicYears.id, s.classGroups.academicYearId))
    .where(toRenew(viewer, ay.id))
    .groupBy(s.students.classGroupId, s.students.courseId, s.courses.name, s.classGroups.code, s.classGroups.yearOfStudy, s.academicYears.label)
    .orderBy(asc(s.courses.name), asc(s.classGroups.yearOfStudy), asc(s.classGroups.code));
  return { academicYear: ay.label, groups: rows };
}

/**
 * For each student, the disciplinas of the plan up to their year that they
 * sat and never passed (em atraso), and those with no published result yet,
 * each with its credits.
 */
export async function standingOf(db: DB, tenantId: string, students: { id: string; courseId: string; yearOfStudy: number }[]) {
  const result = new Map<string, Standing>();
  if (!students.length) return result;
  const courseIds = [...new Set(students.map((x) => x.courseId))];
  const maxYear = Math.max(...students.map((x) => x.yearOfStudy));
  const [plan, published] = await Promise.all([
    db
      .select({ id: s.disciplines.id, courseId: s.disciplines.courseId, yearOfStudy: s.disciplines.yearOfStudy, credits: s.disciplines.credits })
      .from(s.disciplines)
      .where(and(eq(s.disciplines.tenantId, tenantId), inArray(s.disciplines.courseId, courseIds), lte(s.disciplines.yearOfStudy, maxYear))),
    db
      .select({ studentId: s.grades.studentId, disciplineId: s.offerings.disciplineId, result: s.grades.result })
      .from(s.grades)
      .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
      .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
      .where(
        and(
          eq(s.grades.tenantId, tenantId),
          eq(s.gradeSheets.status, "publicada"),
          inArray(
            s.grades.studentId,
            students.map((x) => x.id),
          ),
        ),
      ),
  ]);
  const sat = new Map<string, Map<string, boolean>>(); // student → disciplina → passed in some época
  for (const g of published) {
    const mine = sat.get(g.studentId) ?? new Map<string, boolean>();
    mine.set(g.disciplineId, (mine.get(g.disciplineId) ?? false) || isPassing(g.result));
    sat.set(g.studentId, mine);
  }
  for (const st of students) {
    const mine = sat.get(st.id) ?? new Map<string, boolean>();
    const standing: Standing = { owed: 0, unpublished: 0, owedCredits: 0, unpublishedCredits: 0 };
    for (const d of plan) {
      if (d.courseId !== st.courseId || d.yearOfStudy > st.yearOfStudy) continue;
      if (!mine.has(d.id)) {
        standing.unpublished++;
        standing.unpublishedCredits += d.credits;
      } else if (!mine.get(d.id)) {
        standing.owed++;
        standing.owedCredits += d.credits;
      }
    }
    result.set(st.id, standing);
  }
  return result;
}

export type RenewalGroup = { classGroupId: string } | { courseId: string; withoutTurma: true };

export type RenewalCandidate = {
  studentId: string;
  number: string;
  name: string;
  yearOfStudy: number;
  regime: Regime;
  standing: Standing;
  suggestion: Suggestion;
  /** The turma suggested for the suggested year: same regime and shift as the last one, if there is one. */
  suggestedTurmaId: string | null;
};

type TurmaOption = { id: string; yearOfStudy: number; regime: string; shift: string };

/** A turma of that year: same regime and shift as the student's last turma, else same regime, else the first. */
function pickTurma<T extends TurmaOption>(groups: T[], year: number, regime: string, lastShift: string | null): T | null {
  const ofYear = groups.filter((g) => g.yearOfStudy === year);
  return ofYear.find((g) => g.regime === regime && g.shift === lastShift) ?? ofYear.find((g) => g.regime === regime) ?? ofYear[0] ?? null;
}

/** The students of one turma (or of one course without a turma) still to renew, each with a suggestion. */
export async function getRenewalBatch(viewer: Viewer, group: RenewalGroup) {
  assertRegistrar(viewer);
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) return null;
  const rows = await db
    .select({
      studentId: s.students.id,
      number: s.students.studentNumber,
      name: s.users.fullName,
      courseId: s.students.courseId,
      yearOfStudy: s.students.currentYearOfStudy,
      regime: s.students.regime,
      lastShift: s.classGroups.shift,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(
      and(
        toRenew(viewer, ay.id),
        "classGroupId" in group
          ? eq(s.students.classGroupId, group.classGroupId)
          : and(isNull(s.students.classGroupId), eq(s.students.courseId, group.courseId)),
      ),
    )
    .orderBy(asc(s.users.fullName))
    .limit(200);

  const courseId = rows[0]?.courseId ?? ("courseId" in group ? group.courseId : null);
  const [course] = courseId
    ? await db.select().from(s.courses).where(and(eq(s.courses.id, courseId), eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)))
    : [];
  if (!course) return { academicYear: ay.label, course: null, label: null, students: [], classGroups: [], hasFeePlan: false, rule: progressionRule(null), durationYears: 0 };

  const [label, classGroups, [plan], [inst]] = await Promise.all([
    "classGroupId" in group
      ? db
          .select({ code: s.classGroups.code, year: s.academicYears.label })
          .from(s.classGroups)
          .innerJoin(s.academicYears, eq(s.academicYears.id, s.classGroups.academicYearId))
          .where(and(eq(s.classGroups.id, group.classGroupId), eq(s.classGroups.tenantId, viewer.tenantId)))
          .then(([g]) => (g ? `Turma ${g.code} (${g.year})` : null))
      : Promise.resolve("Sem turma"),
    db
      .select({ id: s.classGroups.id, code: s.classGroups.code, yearOfStudy: s.classGroups.yearOfStudy, regime: s.classGroups.regime, shift: s.classGroups.shift })
      .from(s.classGroups)
      .where(and(eq(s.classGroups.tenantId, viewer.tenantId), eq(s.classGroups.academicYearId, ay.id), eq(s.classGroups.courseId, course.id)))
      .orderBy(asc(s.classGroups.yearOfStudy), asc(s.classGroups.code)),
    db
      .select({ id: s.feePlans.id })
      .from(s.feePlans)
      .where(and(eq(s.feePlans.tenantId, viewer.tenantId), eq(s.feePlans.academicYearId, ay.id), eq(s.feePlans.courseId, course.id))),
    db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, viewer.tenantId)),
  ]);
  const rule: ProgressionRule = progressionRule(inst?.settings);
  const standing = await standingOf(
    db,
    viewer.tenantId,
    rows.map((r) => ({ id: r.studentId, courseId: r.courseId, yearOfStudy: r.yearOfStudy })),
  );

  const students: RenewalCandidate[] = rows.map((r) => {
    const st = standing.get(r.studentId)!;
    const suggestion = suggestProgression({ yearOfStudy: r.yearOfStudy, durationYears: course.durationYears, rule, ...st });
    const turma = pickTurma(classGroups, suggestion.year, r.regime, r.lastShift);
    return {
      studentId: r.studentId,
      number: r.number,
      name: r.name,
      yearOfStudy: r.yearOfStudy,
      regime: r.regime,
      standing: st,
      suggestion,
      suggestedTurmaId: turma?.id ?? null,
    };
  });
  return {
    academicYear: ay.label,
    course: { id: course.id, name: course.name },
    label,
    students,
    classGroups,
    hasFeePlan: !!plan,
    rule,
    durationYears: course.durationYears,
  };
}

export type RenewalItem = { studentId: string; yearOfStudy: number; classGroupId: string | null };

/**
 * Renew each student given, each on its own: one refused (already renewed,
 * suspended meanwhile, a turma of another year) doesn't stop the others.
 */
export async function renewMany(viewer: Viewer, items: RenewalItem[], opts: { generateFees: boolean }) {
  assertRegistrar(viewer);
  if (!items.length) throw new StudentRecordError("Escolha os estudantes a renovar.");
  if (items.length > 200) throw new StudentRecordError("Renove no máximo 200 estudantes de cada vez.");
  if (new Set(items.map((i) => i.studentId)).size !== items.length) throw new StudentRecordError("Há estudantes repetidos.");
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new StudentRecordError("Defina o ano lectivo actual antes de renovar matrículas.");

  const people = await db
    .select({ id: s.students.id, name: s.users.fullName, courseId: s.students.courseId })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(
      and(
        eq(s.students.tenantId, viewer.tenantId),
        inArray(
          s.students.id,
          items.map((i) => i.studentId),
        ),
      ),
    );
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  if (opts.generateFees) {
    const courses = [...new Set(people.map((p) => p.courseId))];
    const plans = await db
      .select({ courseId: s.feePlans.courseId })
      .from(s.feePlans)
      .where(and(eq(s.feePlans.tenantId, viewer.tenantId), eq(s.feePlans.academicYearId, ay.id), inArray(s.feePlans.courseId, courses)));
    if (plans.length < courses.length) {
      throw new StudentRecordError(`O curso não tem plano de propinas para ${ay.label}. Defina-o em Propinas, ou renove sem lançar as facturas.`);
    }
  }

  const renewed: { studentId: string; name: string; leftOut: string }[] = [];
  const refused: { studentId: string; name: string; reason: string }[] = [];
  let invoices = 0;
  for (const item of items) {
    const name = nameOf.get(item.studentId) ?? "Estudante";
    try {
      const r = await renewEnrolment(viewer, item.studentId, { ...item, generateFees: opts.generateFees });
      renewed.push({ studentId: item.studentId, name, leftOut: r.leftOut });
      invoices += r.invoices;
    } catch (e) {
      if (!(e instanceof StudentRecordError)) throw e;
      const detail = e.fieldErrors ? Object.values(e.fieldErrors).join(" ") : "";
      refused.push({ studentId: item.studentId, name, reason: detail || e.message });
    }
  }
  if (renewed.length > 1) {
    await recordAudit({
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: "estudante.matriculas_renovadas",
      entityType: "ano_lectivo",
      entityId: ay.id,
      summary: `Renovou ${renewed.length} matrículas para ${ay.label}${refused.length ? ` (${refused.length} recusadas)` : ""}`,
      metadata: { renewed: renewed.map((r) => r.studentId), refused: refused.map((r) => r.studentId), invoices },
    });
  }
  return { academicYear: ay.label, renewed, refused, invoices };
}

/** The suggested year and turma for one student's renewal, for their page. Null when not in the viewer's âmbito. */
export async function getRenewalSuggestion(viewer: Viewer, studentId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const [st] = await db
    .select({
      courseId: s.students.courseId,
      yearOfStudy: s.students.currentYearOfStudy,
      regime: s.students.regime,
      lastShift: s.classGroups.shift,
      durationYears: s.courses.durationYears,
    })
    .from(s.students)
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!st) return null;
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  const [[inst], standing, groups] = await Promise.all([
    db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, viewer.tenantId)),
    standingOf(db, viewer.tenantId, [{ id: studentId, courseId: st.courseId, yearOfStudy: st.yearOfStudy }]),
    ay
      ? db
          .select({ id: s.classGroups.id, yearOfStudy: s.classGroups.yearOfStudy, regime: s.classGroups.regime, shift: s.classGroups.shift })
          .from(s.classGroups)
          .where(and(eq(s.classGroups.tenantId, viewer.tenantId), eq(s.classGroups.academicYearId, ay.id), eq(s.classGroups.courseId, st.courseId)))
          .orderBy(asc(s.classGroups.code))
      : Promise.resolve([]),
  ]);
  const mine = standing.get(studentId)!;
  const suggestion = suggestProgression({ yearOfStudy: st.yearOfStudy, durationYears: st.durationYears, rule: progressionRule(inst?.settings), ...mine });
  return { standing: mine, suggestion, suggestedTurmaId: pickTurma(groups, suggestion.year, st.regime, st.lastShift)?.id ?? null };
}
