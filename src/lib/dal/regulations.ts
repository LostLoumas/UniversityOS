import "server-only";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { validateRules, type GradingRules } from "@/lib/grading";
import { can } from "@/lib/permissions";
import { getDefaultScheme, rulesFromScheme } from "./rules";

/**
 * Regulamentos de avaliação. The university has a general one (the default);
 * a course or a single disciplina can follow another. A disciplina's own
 * regulation wins over its course's, and the course's over the general one.
 * Only people without an âmbito hold `regulamento.editar`, so nothing here is
 * limited to a faculty or course.
 */

export class RegulationError extends Error {}

function assertEditor(viewer: Viewer) {
  if (!can(viewer, "regulamento.editar")) throw new RegulationError("Sem permissão para alterar regulamentos.");
}

async function loadScheme(viewer: Viewer, id: string) {
  const db = await getDb();
  const [scheme] = await db
    .select()
    .from(s.gradingSchemes)
    .where(and(eq(s.gradingSchemes.id, id), eq(s.gradingSchemes.tenantId, viewer.tenantId)));
  if (!scheme) throw new RegulationError("Regulamento não encontrado.");
  return scheme;
}

/** Every regulation, the general one first, with where each applies. */
export async function listRegulations(viewer: Viewer) {
  assertEditor(viewer);
  const db = await getDb();
  const [schemes, courses, disciplines] = await Promise.all([
    db.select().from(s.gradingSchemes).where(eq(s.gradingSchemes.tenantId, viewer.tenantId)).orderBy(asc(s.gradingSchemes.createdAt)),
    db
      .select({ id: s.courses.id, code: s.courses.code, name: s.courses.name, schemeId: s.courses.gradingSchemeId })
      .from(s.courses)
      .where(eq(s.courses.tenantId, viewer.tenantId))
      .orderBy(asc(s.courses.name)),
    db
      .select({ id: s.disciplines.id, code: s.disciplines.code, name: s.disciplines.name, schemeId: s.disciplines.gradingSchemeId })
      .from(s.disciplines)
      .where(eq(s.disciplines.tenantId, viewer.tenantId))
      .orderBy(asc(s.disciplines.code)),
  ]);
  schemes.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return schemes.map((scheme) => ({
    id: scheme.id,
    name: scheme.name,
    isDefault: scheme.isDefault,
    rules: rulesFromScheme(scheme),
    courses: courses.filter((c) => c.schemeId === scheme.id),
    disciplines: disciplines.filter((d) => d.schemeId === scheme.id),
    /** The general regulation also covers every course with none of its own. */
    coursesByDefault: scheme.isDefault ? courses.filter((c) => !c.schemeId).length : 0,
  }));
}

/** One regulation, with the courses and disciplinas it can be given to. */
export async function getRegulation(viewer: Viewer, id: string) {
  assertEditor(viewer);
  const scheme = await loadScheme(viewer, id);
  const db = await getDb();
  const [courses, disciplines, [{ sheets }]] = await Promise.all([
    db
      .select({ id: s.courses.id, code: s.courses.code, name: s.courses.name, schemeId: s.courses.gradingSchemeId, schemeName: s.gradingSchemes.name })
      .from(s.courses)
      .leftJoin(s.gradingSchemes, eq(s.gradingSchemes.id, s.courses.gradingSchemeId))
      .where(eq(s.courses.tenantId, viewer.tenantId))
      .orderBy(asc(s.courses.name)),
    db
      .select({
        id: s.disciplines.id,
        code: s.disciplines.code,
        name: s.disciplines.name,
        courseId: s.disciplines.courseId,
        yearOfStudy: s.disciplines.yearOfStudy,
        semester: s.disciplines.semesterNumber,
        schemeId: s.disciplines.gradingSchemeId,
        schemeName: s.gradingSchemes.name,
      })
      .from(s.disciplines)
      .leftJoin(s.gradingSchemes, eq(s.gradingSchemes.id, s.disciplines.gradingSchemeId))
      .where(eq(s.disciplines.tenantId, viewer.tenantId))
      .orderBy(asc(s.disciplines.yearOfStudy), asc(s.disciplines.semesterNumber), asc(s.disciplines.code)),
    db.select({ sheets: count() }).from(s.gradeSheets).where(eq(s.gradeSheets.gradingSchemeId, id)),
  ]);
  return {
    id: scheme.id,
    name: scheme.name,
    isDefault: scheme.isDefault,
    rules: rulesFromScheme(scheme),
    courses,
    disciplines,
    /** Pautas already judged by it: it can no longer be deleted. */
    sheets,
  };
}

/** Name and rules. Pautas not yet validated follow the change; validated ones keep their frozen rules. */
export async function saveRegulation(viewer: Viewer, id: string, name: string, rules: GradingRules) {
  assertEditor(viewer);
  const errors = validateRules(rules);
  if (rules.continuousWeight < 0 || rules.continuousWeight > 100) errors.push("O peso deve estar entre 0 e 100%.");
  if (name.trim().length < 3) errors.push("Dê um nome ao regulamento (pelo menos 3 letras).");
  if (errors.length) return errors;
  await loadScheme(viewer, id);
  const db = await getDb();
  await db
    .update(s.gradingSchemes)
    .set({ name: name.trim(), ...rules })
    .where(and(eq(s.gradingSchemes.id, id), eq(s.gradingSchemes.tenantId, viewer.tenantId)));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "regulamento.alterado",
    entityType: "regulamento",
    entityId: id,
    summary: `Alterou o regulamento "${name.trim()}"`,
    metadata: { ...rules },
  });
  return [];
}

/** A new regulation, starting from the general one's rules, applied nowhere yet. */
export async function createRegulation(viewer: Viewer, name: string) {
  assertEditor(viewer);
  const clean = name.trim();
  if (clean.length < 3) throw new RegulationError("Dê um nome ao regulamento (pelo menos 3 letras).");
  const db = await getDb();
  const [taken] = await db
    .select({ id: s.gradingSchemes.id })
    .from(s.gradingSchemes)
    .where(and(eq(s.gradingSchemes.tenantId, viewer.tenantId), eq(s.gradingSchemes.name, clean)));
  if (taken) throw new RegulationError("Já há um regulamento com este nome.");
  const general = await getDefaultScheme(db, viewer.tenantId);
  const rules = general ? rulesFromScheme(general) : undefined;
  const [row] = await db
    .insert(s.gradingSchemes)
    .values({ tenantId: viewer.tenantId, name: clean, isDefault: false, ...rules })
    .returning({ id: s.gradingSchemes.id });
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "regulamento.criado",
    entityType: "regulamento",
    entityId: row.id,
    summary: `Criou o regulamento "${clean}"`,
  });
  return row.id;
}

/**
 * Where a regulation applies: exactly the courses and disciplinas given. A
 * course or disciplina taken from another regulation moves to this one; one
 * left out goes back to the next level (disciplina → curso → geral). The
 * general regulation is never assigned: it is what applies when nothing is.
 */
export async function assignRegulation(viewer: Viewer, id: string, courseIds: string[], disciplineIds: string[]) {
  assertEditor(viewer);
  const scheme = await loadScheme(viewer, id);
  if (scheme.isDefault) throw new RegulationError("O regulamento geral aplica-se a tudo o que não tem regulamento próprio.");
  const db = await getDb();
  const [validCourses, validDisciplines] = await Promise.all([
    courseIds.length
      ? db.select({ id: s.courses.id }).from(s.courses).where(and(eq(s.courses.tenantId, viewer.tenantId), inArray(s.courses.id, courseIds)))
      : [],
    disciplineIds.length
      ? db
          .select({ id: s.disciplines.id })
          .from(s.disciplines)
          .where(and(eq(s.disciplines.tenantId, viewer.tenantId), inArray(s.disciplines.id, disciplineIds)))
      : [],
  ]);
  if (validCourses.length !== new Set(courseIds).size || validDisciplines.length !== new Set(disciplineIds).size) {
    throw new RegulationError("Algum curso ou disciplina não existe.");
  }

  const tenant = (col: typeof s.courses.tenantId | typeof s.disciplines.tenantId) => eq(col, viewer.tenantId);
  await db.transaction(async (tx) => {
    await tx
      .update(s.courses)
      .set({ gradingSchemeId: null })
      .where(and(tenant(s.courses.tenantId), eq(s.courses.gradingSchemeId, id)));
    await tx
      .update(s.disciplines)
      .set({ gradingSchemeId: null })
      .where(and(tenant(s.disciplines.tenantId), eq(s.disciplines.gradingSchemeId, id)));
    if (courseIds.length) {
      await tx.update(s.courses).set({ gradingSchemeId: id }).where(and(tenant(s.courses.tenantId), inArray(s.courses.id, courseIds)));
    }
    if (disciplineIds.length) {
      await tx
        .update(s.disciplines)
        .set({ gradingSchemeId: id })
        .where(and(tenant(s.disciplines.tenantId), inArray(s.disciplines.id, disciplineIds)));
    }
  });
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "regulamento.aplicado",
    entityType: "regulamento",
    entityId: id,
    summary: `Aplicou o regulamento "${scheme.name}" a ${plural(courseIds.length, "curso", "cursos")} e ${plural(disciplineIds.length, "disciplina", "disciplinas")}`,
    metadata: { courseIds, disciplineIds },
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A regulation no course, disciplina or pauta has used. */
export async function deleteRegulation(viewer: Viewer, id: string) {
  assertEditor(viewer);
  const scheme = await loadScheme(viewer, id);
  if (scheme.isDefault) throw new RegulationError("O regulamento geral não pode ser apagado.");
  const db = await getDb();
  const [[{ courses }], [{ disciplines }], [{ sheets }]] = await Promise.all([
    db.select({ courses: count() }).from(s.courses).where(eq(s.courses.gradingSchemeId, id)),
    db.select({ disciplines: count() }).from(s.disciplines).where(eq(s.disciplines.gradingSchemeId, id)),
    db.select({ sheets: count() }).from(s.gradeSheets).where(eq(s.gradeSheets.gradingSchemeId, id)),
  ]);
  if (courses + disciplines) throw new RegulationError("Retire primeiro o regulamento dos cursos e disciplinas onde se aplica.");
  if (sheets) throw new RegulationError("Já houve pautas avaliadas com este regulamento: fica para o histórico.");
  await db.delete(s.gradingSchemes).where(and(eq(s.gradingSchemes.id, id), eq(s.gradingSchemes.tenantId, viewer.tenantId)));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "regulamento.apagado",
    entityType: "regulamento",
    entityId: id,
    summary: `Apagou o regulamento "${scheme.name}"`,
  });
}
