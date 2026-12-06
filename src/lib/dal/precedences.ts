import "server-only";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { isPassing } from "@/lib/grading";
import { can } from "@/lib/permissions";
import { comesBefore, MAX_PRECEDENCES, missingText, planSlot, requiredList, type Required } from "@/lib/precedences";

/** Precedências (src/lib/precedences.ts): what each disciplina requires, and whether a student meets it (or was let in without it). */

export class PrecedenceError extends Error {}

type Reader = Pick<DB, "select">;
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/** What each of these disciplinas requires, in plan order. */
export async function requirementsOf(db: Reader, disciplineIds: string[]) {
  const map = new Map<string, Required[]>();
  if (!disciplineIds.length) return map;
  const rows = await db
    .select({ disciplineId: s.disciplinePrecedences.disciplineId, id: s.disciplines.id, code: s.disciplines.code, name: s.disciplines.name })
    .from(s.disciplinePrecedences)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.disciplinePrecedences.requiresId))
    .where(inArray(s.disciplinePrecedences.disciplineId, disciplineIds))
    .orderBy(asc(s.disciplines.yearOfStudy), asc(s.disciplines.semesterNumber), asc(s.disciplines.code));
  for (const r of rows) map.set(r.disciplineId, [...(map.get(r.disciplineId) ?? []), { id: r.id, code: r.code, name: r.name }]);
  return map;
}

/**
 * For each student, the disciplinas among these whose precedences they don't
 * meet, with what is missing. `takingNow` adds, per student, disciplinas about
 * to be taken in the same matrícula (they count as being taken).
 */
export async function precedenceGaps(
  db: Reader,
  tenantId: string,
  studentIds: string[],
  disciplineIds: string[],
  takingNow: Map<string, Set<string>> = new Map(),
) {
  const gaps = new Map<string, Map<string, Required[]>>();
  const reqs = await requirementsOf(db, disciplineIds);
  if (!reqs.size || !studentIds.length) return gaps;
  const required = [...new Set([...reqs.values()].flat().map((r) => r.id))];

  // Passed in a published pauta, in any época.
  const results = await db
    .select({ studentId: s.grades.studentId, disciplineId: s.offerings.disciplineId, result: s.grades.result })
    .from(s.grades)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .where(and(eq(s.grades.tenantId, tenantId), inArray(s.grades.studentId, studentIds), eq(s.gradeSheets.status, "publicada"), inArray(s.offerings.disciplineId, required)));
  // Still being taken: enrolled, and the result not final (no época normal pauta published yet, or a resit they're on not published).
  const taking = await db
    .select({ studentId: s.offeringEnrollments.studentId, disciplineId: s.offerings.disciplineId })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, tenantId),
        inArray(s.offeringEnrollments.studentId, studentIds),
        inArray(s.offerings.disciplineId, required),
        or(
          sql`not exists (select 1 from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' and gs.status = 'publicada')`,
          sql`exists (select 1 from grade_sheets gs join grades g on g.grade_sheet_id = gs.id where gs.offering_id = ${s.offerings.id} and gs.epoch <> 'normal' and gs.status <> 'publicada' and g.student_id = ${s.offeringEnrollments.studentId})`,
        ),
      ),
    );
  // Dispensas: the Secretaria let the student into the disciplina without its precedências.
  const waived = new Set(
    (
      await db
        .select({ studentId: s.precedenceWaivers.studentId, disciplineId: s.precedenceWaivers.disciplineId })
        .from(s.precedenceWaivers)
        .where(
          and(
            eq(s.precedenceWaivers.tenantId, tenantId),
            inArray(s.precedenceWaivers.studentId, studentIds),
            inArray(s.precedenceWaivers.disciplineId, [...reqs.keys()]),
            isNull(s.precedenceWaivers.revokedAt),
          ),
        )
    ).map((w) => `${w.studentId}:${w.disciplineId}`),
  );
  const met = new Map<string, Set<string>>();
  const add = (studentId: string, disciplineId: string) => met.set(studentId, (met.get(studentId) ?? new Set()).add(disciplineId));
  for (const r of results) if (r.result && isPassing(r.result)) add(r.studentId, r.disciplineId);
  for (const r of taking) add(r.studentId, r.disciplineId);
  for (const [studentId, ids] of takingNow) for (const id of ids) add(studentId, id);

  for (const studentId of studentIds) {
    const has = met.get(studentId) ?? new Set<string>();
    for (const [disciplineId, needs] of reqs) {
      if (waived.has(`${studentId}:${disciplineId}`)) continue;
      const missing = needs.filter((r) => !has.has(r.id));
      if (missing.length) gaps.set(studentId, (gaps.get(studentId) ?? new Map()).set(disciplineId, missing));
    }
  }
  return gaps;
}

/**
 * Which of a matrícula's disciplinas a student may take: one whose
 * precedence is taught earlier in the same batch counts as met, unless that
 * one is itself left out. Returns the disciplinas left out, with what's missing.
 */
export async function leftOut(db: Reader, tenantId: string, studentId: string, disciplineIds: string[], alsoTaking: string[] = []) {
  const out = new Map<string, Required[]>();
  for (let round = 0; round < 6; round++) {
    const taking = new Set([...disciplineIds, ...alsoTaking].filter((id) => !out.has(id)));
    const gaps = (await precedenceGaps(db, tenantId, [studentId], disciplineIds, new Map([[studentId, taking]]))).get(studentId) ?? new Map();
    let grew = false;
    for (const [id, missing] of gaps) {
      if (!out.has(id)) grew = true;
      out.set(id, missing);
    }
    if (!grew) break;
  }
  return out;
}

/** A summary of what was left out, for messages: "Probabilidades (falta a precedência Estatística (EI106))". */
export function leftOutText(names: Map<string, string>, out: Map<string, Required[]>) {
  return [...out].map(([id, missing]) => `${names.get(id) ?? "disciplina"} (${missingText(missing)})`).join("; ");
}

/**
 * For the Secretaria's list: whether the student is taking a disciplina
 * (época normal pauta not published) whose precedence they neither passed
 * nor are still taking. The same rule as precedenceGaps, in SQL.
 */
export const lacksPrecedence = (studentId: AnyPgColumn) => sql`exists (
  select 1 from offering_enrollments oe
  join offerings o on o.id = oe.offering_id
  join discipline_precedences p on p.discipline_id = o.discipline_id
  where oe.student_id = ${studentId}
    and not exists (select 1 from grade_sheets gs where gs.offering_id = o.id and gs.epoch = 'normal' and gs.status = 'publicada')
    and not exists (select 1 from precedence_waivers w where w.student_id = oe.student_id and w.discipline_id = o.discipline_id and w.revoked_at is null)
    and not exists (
      select 1 from grades g join grade_sheets gs on gs.id = g.grade_sheet_id join offerings o2 on o2.id = gs.offering_id
      where g.student_id = oe.student_id and o2.discipline_id = p.requires_id and gs.status = 'publicada' and g.result in ('aprovado', 'dispensado'))
    and not exists (
      select 1 from offering_enrollments oe3 join offerings o3 on o3.id = oe3.offering_id
      where oe3.student_id = oe.student_id and o3.discipline_id = p.requires_id and (
        not exists (select 1 from grade_sheets gs where gs.offering_id = o3.id and gs.epoch = 'normal' and gs.status = 'publicada')
        or exists (select 1 from grade_sheets gs join grades g on g.grade_sheet_id = gs.id
                   where gs.offering_id = o3.id and gs.epoch <> 'normal' and gs.status <> 'publicada' and g.student_id = oe.student_id)))
)`;

/* ───────────── The plano curricular ───────────── */

/** Each disciplina of a course and what it requires. */
export async function coursePrecedences(db: Reader, courseId: string) {
  const ids = (await db.select({ id: s.disciplines.id }).from(s.disciplines).where(eq(s.disciplines.courseId, courseId))).map((d) => d.id);
  return requirementsOf(db, ids);
}

/**
 * Set what a disciplina requires: disciplinas of the same course, of earlier
 * semesters of the plan, at most MAX_PRECEDENCES. Students already enrolled
 * aren't moved; the change applies to the next enrolments.
 */
export async function setPrecedences(viewer: Viewer, disciplineId: string, requiresIds: string[]) {
  if (!can(viewer, "admin.estrutura")) throw new PrecedenceError("Sem permissão para alterar a estrutura académica.");
  if (!isUuid(disciplineId)) throw new PrecedenceError("Disciplina não encontrada.");
  const wanted = [...new Set(requiresIds)];
  if (wanted.some((id) => !isUuid(id))) throw new PrecedenceError("Escolha disciplinas do plano.");
  if (wanted.length > MAX_PRECEDENCES) throw new PrecedenceError(`No máximo ${MAX_PRECEDENCES} precedências por disciplina.`);
  const db = await getDb();
  const [d] = await db
    .select()
    .from(s.disciplines)
    .where(and(eq(s.disciplines.id, disciplineId), eq(s.disciplines.tenantId, viewer.tenantId)));
  if (!d) throw new PrecedenceError("Disciplina não encontrada.");
  const chosen = wanted.length
    ? await db
        .select()
        .from(s.disciplines)
        .where(and(inArray(s.disciplines.id, wanted), eq(s.disciplines.tenantId, viewer.tenantId), eq(s.disciplines.courseId, d.courseId), ne(s.disciplines.id, d.id)))
    : [];
  if (chosen.length !== wanted.length) throw new PrecedenceError("Escolha disciplinas do mesmo plano curricular.");
  chosen.sort((a, b) => planSlot(a) - planSlot(b) || a.code.localeCompare(b.code));
  const late = chosen.filter((c) => !comesBefore(c, d));
  if (late.length) {
    throw new PrecedenceError(`Uma precedência tem de ser de um semestre anterior do plano: ${late.map((c) => `${c.name} (${c.code})`).join(", ")} não é.`);
  }
  const before = (await requirementsOf(db, [d.id])).get(d.id) ?? [];
  const same = before.length === chosen.length && before.every((b) => wanted.includes(b.id));
  if (same) return { changed: false };

  await db.transaction(async (tx) => {
    await tx.delete(s.disciplinePrecedences).where(eq(s.disciplinePrecedences.disciplineId, d.id));
    if (chosen.length) {
      await tx.insert(s.disciplinePrecedences).values(chosen.map((c) => ({ tenantId: viewer.tenantId, disciplineId: d.id, requiresId: c.id })));
    }
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "estrutura.precedencias",
        entityType: "disciplina",
        entityId: d.id,
        summary: chosen.length
          ? `Definiu as precedências de ${d.name} (${d.code}): ${requiredList(chosen.map((c) => ({ id: c.id, code: c.code, name: c.name })))}`
          : `Retirou as precedências de ${d.name} (${d.code})`,
        metadata: { requires: chosen.map((c) => c.code), before: before.map((b) => b.code) },
      },
      tx,
    );
  });
  return { changed: true };
}

/* ───────────── Students enrolled without a precedence ───────────── */

/**
 * The disciplinas a student is taking (época normal pauta not published)
 * whose precedence they no longer meet: they failed it, or never had it.
 */
export async function precedenceAlerts(db: Reader, tenantId: string, studentId: string) {
  const offerings = await db
    .select({
      offeringId: s.offerings.id,
      disciplineId: s.offerings.disciplineId,
      discipline: s.disciplines.name,
      code: s.disciplines.code,
      classCode: s.classGroups.code,
    })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .where(
      and(
        eq(s.offeringEnrollments.tenantId, tenantId),
        eq(s.offeringEnrollments.studentId, studentId),
        sql`not exists (select 1 from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' and gs.status = 'publicada')`,
      ),
    )
    .orderBy(asc(s.disciplines.yearOfStudy), asc(s.disciplines.semesterNumber), asc(s.disciplines.code));
  const gaps = (await precedenceGaps(db, tenantId, [studentId], [...new Set(offerings.map((o) => o.disciplineId))])).get(studentId);
  if (!gaps) return [];
  return offerings.filter((o) => gaps.has(o.disciplineId)).map((o) => ({ ...o, missing: gaps.get(o.disciplineId)! }));
}

/** On an época normal pauta still open: the students on it who don't meet the disciplina's precedences. */
export async function pautaPrecedenceGaps(db: Reader, tenantId: string, offeringId: string, studentIds: string[]) {
  const [o] = await db.select({ disciplineId: s.offerings.disciplineId }).from(s.offerings).where(eq(s.offerings.id, offeringId));
  if (!o) return new Map<string, Required[]>();
  const gaps = await precedenceGaps(db, tenantId, studentIds, [o.disciplineId]);
  return new Map([...gaps].map(([studentId, m]) => [studentId, m.get(o.disciplineId)!]));
}

/**
 * When a pauta is published: the students on it who didn't pass and are
 * taking a disciplina that requires this one now lack its precedence. The
 * Secretaria staff whose âmbito covers the course are told, to decide.
 */
export async function notifyLostPrecedences(db: DB, tenantId: string, sheetId: string) {
  const [sheet] = await db
    .select({
      offeringId: s.gradeSheets.offeringId,
      disciplineId: s.offerings.disciplineId,
      name: s.disciplines.name,
      courseId: s.disciplines.courseId,
      facultyId: s.departments.facultyId,
    })
    .from(s.gradeSheets)
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.courses, eq(s.courses.id, s.disciplines.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .where(eq(s.gradeSheets.id, sheetId));
  if (!sheet) return 0;
  const dependents = await db
    .select({ id: s.disciplinePrecedences.disciplineId })
    .from(s.disciplinePrecedences)
    .where(eq(s.disciplinePrecedences.requiresId, sheet.disciplineId));
  if (!dependents.length) return 0;
  const failed = (await db.select({ studentId: s.grades.studentId, result: s.grades.result }).from(s.grades).where(eq(s.grades.gradeSheetId, sheetId)))
    .filter((g) => !g.result || !isPassing(g.result))
    .map((g) => g.studentId);
  if (!failed.length) return 0;
  // Of those, who is enrolled in a dependent disciplina still being taken and now lacks this one.
  const enrolled = await db
    .select({ studentId: s.offeringEnrollments.studentId, disciplineId: s.offerings.disciplineId })
    .from(s.offeringEnrollments)
    .innerJoin(s.offerings, eq(s.offerings.id, s.offeringEnrollments.offeringId))
    .where(
      and(
        inArray(s.offeringEnrollments.studentId, failed),
        inArray(
          s.offerings.disciplineId,
          dependents.map((d) => d.id),
        ),
        sql`not exists (select 1 from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' and gs.status = 'publicada')`,
      ),
    );
  if (!enrolled.length) return 0;
  const gaps = await precedenceGaps(db, tenantId, [...new Set(enrolled.map((e) => e.studentId))], [...new Set(enrolled.map((e) => e.disciplineId))]);
  const lost = enrolled.filter((e) => gaps.get(e.studentId)?.get(e.disciplineId)?.some((m) => m.id === sheet.disciplineId));
  const students = new Set(lost.map((l) => l.studentId));
  if (!students.size) return 0;

  const staff = await db
    .select({ id: s.users.id })
    .from(s.users)
    .where(
      and(
        eq(s.users.tenantId, tenantId),
        eq(s.users.status, "activo"),
        or(eq(s.users.role, "academic_admin"), sql`${s.users.grants} @> '["estudantes.registar"]'::jsonb`),
        or(
          and(sql`${s.users.scopeFacultyId} is null`, sql`${s.users.scopeCourseId} is null`),
          eq(s.users.scopeCourseId, sheet.courseId),
          eq(s.users.scopeFacultyId, sheet.facultyId),
        ),
      ),
    );
  if (staff.length) {
    const n = students.size;
    await db.insert(s.notifications).values(
      staff.map((u) => ({
        tenantId,
        userId: u.id,
        kind: "academico" as const,
        title: `Sem precedência: ${sheet.name}`,
        body: `${n === 1 ? "1 estudante não ficou aprovado(a)" : `${n} estudantes não ficaram aprovados`} em ${sheet.name} e ${n === 1 ? "está inscrito(a)" : "estão inscritos"} numa disciplina que a tem como precedência. Veja na ficha de cada um, em Estudantes, e decida se ${n === 1 ? "continua" : "continuam"}.`,
        href: "/academico/estudantes?filtro=sem_precedencia",
      })),
    );
  }
  return students.size;
}
