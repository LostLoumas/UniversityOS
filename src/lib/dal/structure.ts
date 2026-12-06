import "server-only";
import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { comesBefore } from "@/lib/precedences";
import { coursePrecedences, leftOut } from "./precedences";
import { resolveScheme } from "./rules";

/**
 * Academic structure: Faculdades → Departamentos → Cursos → plano curricular,
 * the calendar (anos lectivos, semestres), turmas, and which docente teaches
 * each disciplina to each turma. Every change goes to the activity log.
 */

const s = schema;

export class StructureError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

function assertCan(viewer: Viewer) {
  if (!can(viewer, "admin.estrutura")) throw new StructureError("Sem permissão para alterar a estrutura académica.");
}

const isUuid = (v: string | undefined | null): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v);
const code = (v: string) => v.trim().toUpperCase().replace(/\s+/g, "");
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{0,11}$/;

function fail(errors: Record<string, string>) {
  if (Object.keys(errors).length) throw new StructureError("Corrija os campos assinalados.", errors);
}

async function log(viewer: Viewer, action: string, summary: string, entityType: string, entityId: string, executor?: Pick<DB, "insert">) {
  await recordAudit({ tenantId: viewer.tenantId, actorUserId: viewer.userId, action, summary, entityType, entityId }, executor);
}

/** Unique-code check within the tenant (and optional extra scope), ignoring the row being edited. */
async function codeTaken(
  db: DB,
  table: typeof s.faculties | typeof s.departments | typeof s.courses | typeof s.disciplines,
  tenantId: string,
  value: string,
  exceptId?: string,
) {
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.tenantId, tenantId), eq(table.code, value), exceptId ? ne(table.id, exceptId) : undefined));
  return !!row;
}

/* ───────────── Organisation ───────────── */

export async function getOrganisation(viewer: Viewer) {
  const db = await getDb();
  const t = viewer.tenantId;
  const [faculties, departments, courses, studentCounts, disciplineCounts] = await Promise.all([
    db.select().from(s.faculties).where(eq(s.faculties.tenantId, t)).orderBy(asc(s.faculties.name)),
    db.select().from(s.departments).where(eq(s.departments.tenantId, t)).orderBy(asc(s.departments.name)),
    db.select().from(s.courses).where(eq(s.courses.tenantId, t)).orderBy(asc(s.courses.name)),
    db.select({ courseId: s.students.courseId, n: count() }).from(s.students).where(eq(s.students.tenantId, t)).groupBy(s.students.courseId),
    db
      .select({ courseId: s.disciplines.courseId, n: count() })
      .from(s.disciplines)
      .where(eq(s.disciplines.tenantId, t))
      .groupBy(s.disciplines.courseId),
  ]);
  const students = new Map(studentCounts.map((r) => [r.courseId, r.n]));
  const disciplines = new Map(disciplineCounts.map((r) => [r.courseId, r.n]));
  return faculties.map((f) => ({
    ...f,
    departments: departments
      .filter((d) => d.facultyId === f.id)
      .map((d) => ({
        ...d,
        courses: courses
          .filter((c) => c.departmentId === d.id)
          .map((c) => ({ ...c, students: students.get(c.id) ?? 0, disciplines: disciplines.get(c.id) ?? 0 })),
      })),
  }));
}

export async function saveFaculty(viewer: Viewer, input: { id?: string; code: string; name: string }) {
  assertCan(viewer);
  const db = await getDb();
  const c = code(input.code);
  const name = input.name.trim();
  const errors: Record<string, string> = {};
  if (!CODE_RE.test(c)) errors.code = "Código de 1 a 12 letras ou números (ex.: FE).";
  else if (await codeTaken(db, s.faculties, viewer.tenantId, c, input.id)) errors.code = "Já existe uma faculdade com este código.";
  if (name.length < 3) errors.name = "Indique o nome.";
  fail(errors);
  if (input.id) {
    const [row] = await db
      .update(s.faculties)
      .set({ code: c, name })
      .where(and(eq(s.faculties.id, input.id), eq(s.faculties.tenantId, viewer.tenantId)))
      .returning();
    if (!row) throw new StructureError("Faculdade não encontrada.");
    await log(viewer, "estrutura.faculdade", `Alterou a faculdade ${name}`, "faculdade", row.id);
    return row;
  }
  const [row] = await db.insert(s.faculties).values({ tenantId: viewer.tenantId, code: c, name }).returning();
  await log(viewer, "estrutura.faculdade", `Criou a faculdade ${name}`, "faculdade", row.id);
  return row;
}

export async function saveDepartment(viewer: Viewer, input: { id?: string; facultyId: string; code: string; name: string }) {
  assertCan(viewer);
  const db = await getDb();
  const c = code(input.code);
  const name = input.name.trim();
  const errors: Record<string, string> = {};
  const [faculty] = isUuid(input.facultyId)
    ? await db.select().from(s.faculties).where(and(eq(s.faculties.id, input.facultyId), eq(s.faculties.tenantId, viewer.tenantId)))
    : [];
  if (!faculty) errors.facultyId = "Escolha a faculdade.";
  if (!CODE_RE.test(c)) errors.code = "Código de 1 a 12 letras ou números (ex.: DEI).";
  else if (await codeTaken(db, s.departments, viewer.tenantId, c, input.id)) errors.code = "Já existe um departamento com este código.";
  if (name.length < 3) errors.name = "Indique o nome.";
  fail(errors);
  const values = { facultyId: faculty.id, code: c, name };
  if (input.id) {
    const [row] = await db
      .update(s.departments)
      .set(values)
      .where(and(eq(s.departments.id, input.id), eq(s.departments.tenantId, viewer.tenantId)))
      .returning();
    if (!row) throw new StructureError("Departamento não encontrado.");
    await log(viewer, "estrutura.departamento", `Alterou o departamento ${name}`, "departamento", row.id);
    return row;
  }
  const [row] = await db.insert(s.departments).values({ tenantId: viewer.tenantId, ...values }).returning();
  await log(viewer, "estrutura.departamento", `Criou o departamento ${name} (${faculty.name})`, "departamento", row.id);
  return row;
}

export async function saveCourse(
  viewer: Viewer,
  input: { id?: string; departmentId: string; code: string; name: string; degree: string; durationYears: number },
) {
  assertCan(viewer);
  const db = await getDb();
  const c = code(input.code);
  const name = input.name.trim();
  const errors: Record<string, string> = {};
  const [dep] = isUuid(input.departmentId)
    ? await db.select().from(s.departments).where(and(eq(s.departments.id, input.departmentId), eq(s.departments.tenantId, viewer.tenantId)))
    : [];
  if (!dep) errors.departmentId = "Escolha o departamento.";
  if (!CODE_RE.test(c)) errors.code = "Código de 1 a 12 letras ou números (ex.: EI).";
  else if (await codeTaken(db, s.courses, viewer.tenantId, c, input.id)) errors.code = "Já existe um curso com este código.";
  if (name.length < 3) errors.name = "Indique o nome.";
  if (!["Licenciatura", "Mestrado", "Doutoramento", "Bacharelato"].includes(input.degree)) errors.degree = "Escolha o grau.";
  if (!Number.isInteger(input.durationYears) || input.durationYears < 1 || input.durationYears > 7) errors.durationYears = "Entre 1 e 7 anos.";
  if (input.id && !errors.durationYears) {
    const [{ maxYear }] = await db
      .select({ maxYear: sql<number>`coalesce(max(${s.disciplines.yearOfStudy}), 0)::int` })
      .from(s.disciplines)
      .where(eq(s.disciplines.courseId, input.id));
    if (maxYear > input.durationYears) errors.durationYears = `O plano curricular já tem disciplinas do ${maxYear}.º ano.`;
  }
  fail(errors);
  const values = { departmentId: dep.id, code: c, name, degree: input.degree, durationYears: input.durationYears };
  if (input.id) {
    const [row] = await db
      .update(s.courses)
      .set(values)
      .where(and(eq(s.courses.id, input.id), eq(s.courses.tenantId, viewer.tenantId)))
      .returning();
    if (!row) throw new StructureError("Curso não encontrado.");
    await log(viewer, "estrutura.curso", `Alterou o curso ${name}`, "curso", row.id);
    return row;
  }
  const [row] = await db.insert(s.courses).values({ tenantId: viewer.tenantId, ...values }).returning();
  await log(viewer, "estrutura.curso", `Criou o curso ${input.degree} em ${name}`, "curso", row.id);
  return row;
}

/* ───────────── Curriculum ───────────── */

export async function getCurriculum(viewer: Viewer, courseId: string) {
  if (!isUuid(courseId)) return null;
  const db = await getDb();
  const [course] = await db
    .select({ course: s.courses, department: s.departments.name, faculty: s.faculties.name })
    .from(s.courses)
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .where(and(eq(s.courses.id, courseId), eq(s.courses.tenantId, viewer.tenantId)));
  if (!course) return null;
  const disciplines = await db
    .select()
    .from(s.disciplines)
    .where(and(eq(s.disciplines.courseId, courseId), eq(s.disciplines.tenantId, viewer.tenantId)))
    .orderBy(asc(s.disciplines.yearOfStudy), asc(s.disciplines.semesterNumber), asc(s.disciplines.code));
  return { ...course, disciplines, precedences: await coursePrecedences(db, courseId) };
}

export async function saveDiscipline(
  viewer: Viewer,
  input: {
    id?: string;
    courseId: string;
    code: string;
    name: string;
    yearOfStudy: number;
    semesterNumber: number;
    credits: number;
    workloadHours: number;
  },
) {
  assertCan(viewer);
  const db = await getDb();
  const [course] = isUuid(input.courseId)
    ? await db.select().from(s.courses).where(and(eq(s.courses.id, input.courseId), eq(s.courses.tenantId, viewer.tenantId)))
    : [];
  if (!course) throw new StructureError("Curso não encontrado.");
  const c = code(input.code);
  const name = input.name.trim();
  const errors: Record<string, string> = {};
  if (!CODE_RE.test(c)) errors.code = "Código de 1 a 12 letras ou números (ex.: EI101).";
  else if (await codeTaken(db, s.disciplines, viewer.tenantId, c, input.id)) errors.code = "Já existe uma disciplina com este código.";
  if (name.length < 3) errors.name = "Indique o nome.";
  if (!Number.isInteger(input.yearOfStudy) || input.yearOfStudy < 1 || input.yearOfStudy > course.durationYears) {
    errors.yearOfStudy = `Entre 1 e ${course.durationYears}.`;
  }
  if (![1, 2].includes(input.semesterNumber)) errors.semesterNumber = "1.º ou 2.º semestre.";
  if (!Number.isInteger(input.credits) || input.credits < 1 || input.credits > 30) errors.credits = "Entre 1 e 30.";
  if (!Number.isInteger(input.workloadHours) || input.workloadHours < 1 || input.workloadHours > 600) errors.workloadHours = "Entre 1 e 600 horas.";
  fail(errors);
  if (input.id && isUuid(input.id)) {
    // Moving it in the plan keeps every precedence pointing to an earlier semester.
    const slot = { yearOfStudy: input.yearOfStudy, semesterNumber: input.semesterNumber };
    const requires = await db
      .select({ name: s.disciplines.name, yearOfStudy: s.disciplines.yearOfStudy, semesterNumber: s.disciplines.semesterNumber })
      .from(s.disciplinePrecedences)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.disciplinePrecedences.requiresId))
      .where(eq(s.disciplinePrecedences.disciplineId, input.id));
    const requiredBy = await db
      .select({ name: s.disciplines.name, yearOfStudy: s.disciplines.yearOfStudy, semesterNumber: s.disciplines.semesterNumber })
      .from(s.disciplinePrecedences)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.disciplinePrecedences.disciplineId))
      .where(eq(s.disciplinePrecedences.requiresId, input.id));
    const tooEarly = requires.filter((r) => !comesBefore(r, slot));
    const tooLate = requiredBy.filter((r) => !comesBefore(slot, r));
    if (tooEarly.length || tooLate.length) {
      throw new StructureError(
        tooEarly.length
          ? `Tem como precedência ${tooEarly.map((r) => r.name).join(", ")}, que ficaria no mesmo semestre ou depois. Retire primeiro a precedência.`
          : `É precedência de ${tooLate.map((r) => r.name).join(", ")}, que ficaria no mesmo semestre ou antes. Retire primeiro a precedência.`,
      );
    }
  }
  const values = {
    code: c,
    name,
    yearOfStudy: input.yearOfStudy,
    semesterNumber: input.semesterNumber,
    credits: input.credits,
    workloadHours: input.workloadHours,
  };
  if (input.id) {
    const [row] = await db
      .update(s.disciplines)
      .set(values)
      .where(and(eq(s.disciplines.id, input.id), eq(s.disciplines.tenantId, viewer.tenantId), eq(s.disciplines.courseId, course.id)))
      .returning();
    if (!row) throw new StructureError("Disciplina não encontrada.");
    await log(viewer, "estrutura.disciplina", `Alterou a disciplina ${c} ${name}`, "disciplina", row.id);
    return row;
  }
  const [row] = await db.insert(s.disciplines).values({ tenantId: viewer.tenantId, courseId: course.id, ...values }).returning();
  await log(viewer, "estrutura.disciplina", `Acrescentou ${c} ${name} ao plano de ${course.name}`, "disciplina", row.id);
  return row;
}

/* ───────────── Calendar ───────────── */

export async function getCalendar(viewer: Viewer) {
  const db = await getDb();
  const [years, semesters] = await Promise.all([
    db.select().from(s.academicYears).where(eq(s.academicYears.tenantId, viewer.tenantId)).orderBy(asc(s.academicYears.startsOn)),
    db.select().from(s.semesters).where(eq(s.semesters.tenantId, viewer.tenantId)).orderBy(asc(s.semesters.number)),
  ]);
  return years.reverse().map((y) => ({ ...y, semesters: semesters.filter((x) => x.academicYearId === y.id) }));
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export async function createAcademicYear(viewer: Viewer, input: { startsOn: string; endsOn: string }) {
  assertCan(viewer);
  const errors: Record<string, string> = {};
  if (!ISO.test(input.startsOn)) errors.startsOn = "Data inválida.";
  if (!ISO.test(input.endsOn)) errors.endsOn = "Data inválida.";
  else if (input.endsOn <= input.startsOn) errors.endsOn = "Tem de terminar depois de começar.";
  fail(errors);
  const y = Number(input.startsOn.slice(0, 4));
  const label = `${y}/${y + 1}`;
  const db = await getDb();
  const [exists] = await db
    .select({ id: s.academicYears.id })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, viewer.tenantId), eq(s.academicYears.label, label)));
  if (exists) throw new StructureError(`O ano lectivo ${label} já existe.`, { startsOn: `O ano lectivo ${label} já existe.` });
  const [row] = await db.insert(s.academicYears).values({ tenantId: viewer.tenantId, label, ...input }).returning();
  await log(viewer, "estrutura.calendario", `Criou o ano lectivo ${label}`, "ano_lectivo", row.id);
  return row;
}

export async function saveSemester(
  viewer: Viewer,
  input: { id?: string; academicYearId: string; number: number; startsOn: string; endsOn: string },
) {
  assertCan(viewer);
  const db = await getDb();
  const [year] = isUuid(input.academicYearId)
    ? await db.select().from(s.academicYears).where(and(eq(s.academicYears.id, input.academicYearId), eq(s.academicYears.tenantId, viewer.tenantId)))
    : [];
  if (!year) throw new StructureError("Ano lectivo não encontrado.");
  const errors: Record<string, string> = {};
  if (![1, 2].includes(input.number)) errors.number = "1.º ou 2.º semestre.";
  if (!ISO.test(input.startsOn)) errors.startsOn = "Data inválida.";
  if (!ISO.test(input.endsOn)) errors.endsOn = "Data inválida.";
  else if (input.endsOn <= input.startsOn) errors.endsOn = "Tem de terminar depois de começar.";
  if (!errors.startsOn && (input.startsOn < year.startsOn || input.endsOn > year.endsOn)) {
    errors.startsOn = `Dentro do ano lectivo (${year.startsOn.split("-").reverse().join("/")} a ${year.endsOn.split("-").reverse().join("/")}).`;
  }
  if (!errors.number) {
    const [dup] = await db
      .select({ id: s.semesters.id })
      .from(s.semesters)
      .where(and(eq(s.semesters.academicYearId, year.id), eq(s.semesters.number, input.number), input.id ? ne(s.semesters.id, input.id) : undefined));
    if (dup) errors.number = `O ${input.number}.º semestre já existe neste ano.`;
  }
  fail(errors);
  const values = { number: input.number, label: `${input.number}.º Semestre`, startsOn: input.startsOn, endsOn: input.endsOn };
  if (input.id) {
    const [row] = await db
      .update(s.semesters)
      .set(values)
      .where(and(eq(s.semesters.id, input.id), eq(s.semesters.tenantId, viewer.tenantId)))
      .returning();
    if (!row) throw new StructureError("Semestre não encontrado.");
    await log(viewer, "estrutura.calendario", `Alterou as datas do ${values.label} de ${year.label}`, "semestre", row.id);
    return row;
  }
  const [row] = await db.insert(s.semesters).values({ tenantId: viewer.tenantId, academicYearId: year.id, ...values }).returning();
  await log(viewer, "estrutura.calendario", `Criou o ${values.label} de ${year.label}`, "semestre", row.id);
  return row;
}

/** Make a semester (and its academic year) the current one. Everything "current" in the portals follows. */
export async function setCurrentSemester(viewer: Viewer, semesterId: string) {
  assertCan(viewer);
  const db = await getDb();
  const [sem] = isUuid(semesterId)
    ? await db
        .select({ semester: s.semesters, year: s.academicYears })
        .from(s.semesters)
        .innerJoin(s.academicYears, eq(s.academicYears.id, s.semesters.academicYearId))
        .where(and(eq(s.semesters.id, semesterId), eq(s.semesters.tenantId, viewer.tenantId)))
    : [];
  if (!sem) throw new StructureError("Semestre não encontrado.");
  await db.transaction(async (tx) => {
    await tx.update(s.semesters).set({ isCurrent: false }).where(eq(s.semesters.tenantId, viewer.tenantId));
    await tx.update(s.academicYears).set({ isCurrent: false }).where(eq(s.academicYears.tenantId, viewer.tenantId));
    await tx.update(s.semesters).set({ isCurrent: true }).where(eq(s.semesters.id, sem.semester.id));
    await tx.update(s.academicYears).set({ isCurrent: true }).where(eq(s.academicYears.id, sem.year.id));
    await log(
      viewer,
      "estrutura.calendario",
      `Definiu ${sem.semester.label} de ${sem.year.label} como período actual`,
      "semestre",
      sem.semester.id,
      tx,
    );
  });
}

/* ───────────── Turmas ───────────── */

export async function listClassGroups(viewer: Viewer, academicYearId?: string) {
  const db = await getDb();
  const years = await db
    .select()
    .from(s.academicYears)
    .where(eq(s.academicYears.tenantId, viewer.tenantId))
    .orderBy(asc(s.academicYears.startsOn));
  const year = years.find((y) => y.id === academicYearId) ?? years.find((y) => y.isCurrent) ?? years.at(-1) ?? null;
  if (!year) return { years, year: null, groups: [] };
  const groups = await db
    .select({
      group: s.classGroups,
      course: s.courses.name,
      courseCode: s.courses.code,
      students: sql<number>`(select count(*)::int from students st where st.class_group_id = ${s.classGroups.id})`,
      offerings: sql<number>`(select count(*)::int from offerings o where o.class_group_id = ${s.classGroups.id})`,
      unassigned: sql<number>`(select count(*)::int from offerings o where o.class_group_id = ${s.classGroups.id} and o.lecturer_id is null)`,
    })
    .from(s.classGroups)
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .where(and(eq(s.classGroups.tenantId, viewer.tenantId), eq(s.classGroups.academicYearId, year.id)))
    .orderBy(asc(s.courses.name), asc(s.classGroups.yearOfStudy), asc(s.classGroups.code));
  return { years: [...years].reverse(), year, groups };
}

const SHIFTS = ["manha", "tarde", "noite"] as const;
const REGIMES = ["regular", "pos_laboral", "fim_de_semana"] as const;

export async function createClassGroup(
  viewer: Viewer,
  input: { courseId: string; academicYearId: string; yearOfStudy: number; code: string; regime: string; shift: string },
) {
  assertCan(viewer);
  const db = await getDb();
  const errors: Record<string, string> = {};
  const [course] = isUuid(input.courseId)
    ? await db.select().from(s.courses).where(and(eq(s.courses.id, input.courseId), eq(s.courses.tenantId, viewer.tenantId)))
    : [];
  const [year] = isUuid(input.academicYearId)
    ? await db.select().from(s.academicYears).where(and(eq(s.academicYears.id, input.academicYearId), eq(s.academicYears.tenantId, viewer.tenantId)))
    : [];
  if (!course) errors.courseId = "Escolha o curso.";
  if (!year) errors.academicYearId = "Escolha o ano lectivo.";
  if (course && (!Number.isInteger(input.yearOfStudy) || input.yearOfStudy < 1 || input.yearOfStudy > course.durationYears)) {
    errors.yearOfStudy = `Entre 1 e ${course.durationYears}.`;
  }
  const c = code(input.code);
  if (!CODE_RE.test(c)) errors.code = "Código de 1 a 12 letras ou números (ex.: EI1-M1).";
  if (!REGIMES.includes(input.regime as (typeof REGIMES)[number])) errors.regime = "Escolha o regime.";
  if (!SHIFTS.includes(input.shift as (typeof SHIFTS)[number])) errors.shift = "Escolha o turno.";
  if (year && !errors.code) {
    const [dup] = await db
      .select({ id: s.classGroups.id })
      .from(s.classGroups)
      .where(and(eq(s.classGroups.tenantId, viewer.tenantId), eq(s.classGroups.academicYearId, year.id), eq(s.classGroups.code, c)));
    if (dup) errors.code = `Já existe a turma ${c} em ${year.label}.`;
  }
  fail(errors);
  const [row] = await db
    .insert(s.classGroups)
    .values({
      tenantId: viewer.tenantId,
      courseId: course.id,
      academicYearId: year.id,
      yearOfStudy: input.yearOfStudy,
      code: c,
      regime: input.regime as (typeof REGIMES)[number],
      shift: input.shift as (typeof SHIFTS)[number],
    })
    .returning();
  await log(viewer, "estrutura.turma", `Criou a turma ${c} (${course.name}, ${year.label})`, "turma", row.id);
  return row;
}

export async function getClassGroup(viewer: Viewer, classGroupId: string) {
  if (!isUuid(classGroupId)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ group: s.classGroups, course: s.courses, year: s.academicYears })
    .from(s.classGroups)
    .innerJoin(s.courses, eq(s.courses.id, s.classGroups.courseId))
    .innerJoin(s.academicYears, eq(s.academicYears.id, s.classGroups.academicYearId))
    .where(and(eq(s.classGroups.id, classGroupId), eq(s.classGroups.tenantId, viewer.tenantId)));
  if (!row) return null;

  const [offerings, curriculum, lecturers, [{ students }]] = await Promise.all([
    db
      .select({
        id: s.offerings.id,
        disciplineId: s.disciplines.id,
        code: s.disciplines.code,
        name: s.disciplines.name,
        semester: s.semesters.label,
        semesterNumber: s.semesters.number,
        lecturerId: s.offerings.lecturerId,
        sheetStatus: sql<string | null>`(select gs.status::text from grade_sheets gs where gs.offering_id = ${s.offerings.id} and gs.epoch = 'normal' limit 1)`,
      })
      .from(s.offerings)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
      .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
      .where(eq(s.offerings.classGroupId, classGroupId))
      .orderBy(asc(s.semesters.number), asc(s.disciplines.code)),
    db
      .select({ id: s.disciplines.id, semesterNumber: s.disciplines.semesterNumber })
      .from(s.disciplines)
      .where(and(eq(s.disciplines.courseId, row.course.id), eq(s.disciplines.yearOfStudy, row.group.yearOfStudy))),
    db
      .select({ id: s.lecturers.id, name: s.users.fullName, title: s.lecturers.academicTitle, status: s.users.status, role: s.users.role })
      .from(s.lecturers)
      .innerJoin(s.users, eq(s.users.id, s.lecturers.userId))
      .where(eq(s.lecturers.tenantId, viewer.tenantId))
      .orderBy(asc(s.users.fullName)),
    db.select({ students: count() }).from(s.students).where(eq(s.students.classGroupId, classGroupId)),
  ]);
  const offered = new Set(offerings.map((o) => o.disciplineId));
  return {
    ...row,
    offerings,
    missing: curriculum.filter((d) => !offered.has(d.id)).length,
    curriculumSize: curriculum.length,
    lecturers: lecturers.filter((l) => l.role === "lecturer" && l.status === "activo"),
    students,
  };
}

/**
 * Create the turma's offerings from the plano curricular (disciplinas of the
 * course and year, in the semester with the same number), each with an empty
 * pauta, and enrol the turma's students. Disciplinas already offered are kept.
 */
export async function generateOfferings(viewer: Viewer, classGroupId: string) {
  assertCan(viewer);
  const db = await getDb();
  const detail = await getClassGroup(viewer, classGroupId);
  if (!detail) throw new StructureError("Turma não encontrada.");
  const { group, course, year } = detail;

  const [curriculum, semesters, students, existing] = await Promise.all([
    db
      .select()
      .from(s.disciplines)
      .where(and(eq(s.disciplines.courseId, course.id), eq(s.disciplines.yearOfStudy, group.yearOfStudy))),
    db.select().from(s.semesters).where(eq(s.semesters.academicYearId, year.id)),
    db
      .select({ id: s.students.id, name: s.users.fullName })
      .from(s.students)
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .where(eq(s.students.classGroupId, group.id)),
    db.select({ disciplineId: s.offerings.disciplineId }).from(s.offerings).where(eq(s.offerings.classGroupId, group.id)),
  ]);
  if (curriculum.length === 0) throw new StructureError(`O plano curricular de ${course.name} não tem disciplinas do ${group.yearOfStudy}.º ano.`);
  const offered = new Set(existing.map((e) => e.disciplineId));
  const todo = curriculum.filter((d) => !offered.has(d.id));
  const missingSemesters = [...new Set(todo.map((d) => d.semesterNumber))].filter((n) => !semesters.some((x) => x.number === n));
  if (missingSemesters.length) {
    throw new StructureError(`Crie primeiro o ${missingSemesters.join(".º e ")}.º semestre de ${year.label} no calendário.`);
  }
  if (todo.length === 0) return { opened: 0, leftOut: [] as { discipline: string; students: string[] }[] };

  // Each student is put only in the disciplinas whose precedences they meet
  // (or will, taking the other in this turma first); the rest are reported.
  const skip = new Map<string, Set<string>>();
  for (const st of students) {
    const out = await leftOut(db, viewer.tenantId, st.id, todo.map((d) => d.id));
    for (const id of out.keys()) skip.set(id, (skip.get(id) ?? new Set()).add(st.id));
  }

  // Two clicks at once: the unique index lets only one create each disciplina;
  // the other skips it and reports what it really opened.
  return db.transaction(async (tx) => {
    let opened = 0;
    const notEnrolled: { discipline: string; students: string[] }[] = [];
    for (const d of todo) {
      const semester = semesters.find((x) => x.number === d.semesterNumber)!;
      const [offering] = await tx
        .insert(s.offerings)
        .values({ tenantId: viewer.tenantId, disciplineId: d.id, semesterId: semester.id, classGroupId: group.id })
        .onConflictDoNothing()
        .returning();
      if (!offering) continue;
      opened++;
      const skipped = skip.get(d.id) ?? new Set<string>();
      const enrolled = students.filter((st) => !skipped.has(st.id));
      if (enrolled.length) {
        await tx
          .insert(s.offeringEnrollments)
          .values(enrolled.map((st) => ({ tenantId: viewer.tenantId, offeringId: offering.id, studentId: st.id })))
          .onConflictDoNothing();
      }
      if (skipped.size) notEnrolled.push({ discipline: d.name, students: students.filter((st) => skipped.has(st.id)).map((st) => st.name) });
      const scheme = await resolveScheme(tx as unknown as DB, viewer.tenantId, offering.id);
      await tx.insert(s.gradeSheets).values({ tenantId: viewer.tenantId, offeringId: offering.id, gradingSchemeId: scheme.id });
    }
    if (opened) {
      await log(
        viewer,
        "estrutura.turma",
        `Abriu ${opened} ${opened === 1 ? "disciplina" : "disciplinas"} na turma ${group.code} (${year.label})${
          notEnrolled.length ? `; sem precedência, não inscritos: ${notEnrolled.map((n) => `${n.discipline} (${n.students.join(", ")})`).join("; ")}` : ""
        }`,
        "turma",
        group.id,
        tx,
      );
    }
    return { opened, leftOut: notEnrolled };
  });
}

export async function assignLecturer(viewer: Viewer, offeringId: string, lecturerId: string | null) {
  assertCan(viewer);
  const db = await getDb();
  const [row] = isUuid(offeringId)
    ? await db
        .select({ offering: s.offerings, discipline: s.disciplines.name, classCode: s.classGroups.code })
        .from(s.offerings)
        .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
        .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
        .where(and(eq(s.offerings.id, offeringId), eq(s.offerings.tenantId, viewer.tenantId)))
    : [];
  if (!row) throw new StructureError("Disciplina da turma não encontrada.");
  if (row.offering.lecturerId === lecturerId) return;

  let lecturer: { userId: string; name: string } | null = null;
  if (lecturerId) {
    const [l] = isUuid(lecturerId)
      ? await db
          .select({ userId: s.lecturers.userId, name: s.users.fullName, role: s.users.role, status: s.users.status })
          .from(s.lecturers)
          .innerJoin(s.users, eq(s.users.id, s.lecturers.userId))
          .where(and(eq(s.lecturers.id, lecturerId), eq(s.lecturers.tenantId, viewer.tenantId)))
      : [];
    if (!l || l.role !== "lecturer" || l.status !== "activo") throw new StructureError("Docente inválido.");
    lecturer = l;
  }

  await db.transaction(async (tx) => {
    await tx.update(s.offerings).set({ lecturerId }).where(eq(s.offerings.id, row.offering.id));
    if (lecturer) {
      const [sheet] = await tx
        .select({ id: s.gradeSheets.id })
        .from(s.gradeSheets)
        .where(and(eq(s.gradeSheets.offeringId, row.offering.id), eq(s.gradeSheets.epoch, "normal")));
      await tx.insert(s.notifications).values({
        tenantId: viewer.tenantId,
        userId: lecturer.userId,
        kind: "academico",
        title: "Nova disciplina atribuída",
        body: `Foi-lhe atribuída ${row.discipline} na turma ${row.classCode}.`,
        href: sheet ? `/docente/pautas/${sheet.id}` : "/docente",
      });
    }
    await log(
      viewer,
      "estrutura.docente",
      lecturer
        ? `Atribuiu ${row.discipline} (${row.classCode}) a ${lecturer.name}`
        : `Retirou o docente de ${row.discipline} (${row.classCode})`,
      "oferta",
      row.offering.id,
      tx,
    );
  });
}

/* ───────────── Removal ───────────── */

const REMOVABLE = {
  faculdade: { table: s.faculties, label: "a faculdade" },
  departamento: { table: s.departments, label: "o departamento" },
  curso: { table: s.courses, label: "o curso" },
  disciplina: { table: s.disciplines, label: "a disciplina" },
  turma: { table: s.classGroups, label: "a turma" },
} as const;
export type RemovableKind = keyof typeof REMOVABLE;

/**
 * Remove an item that nothing depends on yet (a mistake, typically). Items in
 * use (a course with students, a turma with pautas…) are refused by the
 * database's foreign keys and reported as such.
 */
export async function removeItem(viewer: Viewer, kind: RemovableKind, id: string) {
  assertCan(viewer);
  const spec = REMOVABLE[kind];
  if (!spec || !isUuid(id)) throw new StructureError("Item desconhecido.");
  const db = await getDb();
  const table = spec.table;
  const [item] = await db
    .select({ id: table.id, name: kind === "turma" ? s.classGroups.code : (table as typeof s.courses).name })
    .from(table)
    .where(and(eq(table.id, id), eq(table.tenantId, viewer.tenantId)));
  if (!item) throw new StructureError("Item não encontrado.");
  try {
    await db.transaction(async (tx) => {
      await tx.delete(table).where(eq(table.id, id));
      await log(viewer, `estrutura.${kind}`, `Removeu ${spec.label} ${item.name}`, kind, id, tx);
    });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "23503") {
      throw new StructureError(`Não é possível remover ${spec.label} ${item.name}: já está a ser usado(a).`);
    }
    throw e;
  }
}

