import "server-only";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, ilike, inArray, isNull, like, ne, not, or, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { hashPassword } from "@/lib/password";
import { recordAudit } from "@/lib/audit";
import { can, canAny } from "@/lib/permissions";
import { fold, todayInLuanda } from "@/lib/locale";
import {
  ACTIVATION_HOURS,
  ACTIVATION_MAX_ATTEMPTS,
  csvToRows,
  emailLocalPart,
  generateActivationCode,
  MIN_PASSWORD_LENGTH,
  normalizeActivationCode,
  validateStudentRow,
  type FieldErrors,
  type RegistrationContext,
  type StudentRegistration,
  type StudentRowInput,
} from "@/lib/registration";
import { courseInScope } from "./scope";
import { lacksPrecedence } from "./precedences";
import { notifyOutgrownRooms } from "./timetable";

/**
 * Student registration by the Secretaria Académica, account activation by the
 * student, and fee plans. Every query is scoped to the viewer's tenant.
 *
 * A registered student has no password: the Secretaria hands over a one-time
 * activation code (only its hash is stored) and the student chooses a password
 * at /ativar. Re-issuing a code for an active account works as a password reset.
 */

const s = schema;

export class RegistrationError extends Error {
  constructor(
    message: string,
    readonly rowErrors: { index: number; errors: FieldErrors }[] = [],
  ) {
    super(message);
  }
}

function assertRegistrar(viewer: Viewer) {
  if (!can(viewer, "estudantes.registar")) {
    throw new RegistrationError("Só a secretaria académica pode registar estudantes.");
  }
}

const hashCode = (tenantId: string, code: string) =>
  createHash("sha256").update(`${tenantId}:${code}`).digest("hex");

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/* ───────────── Context ───────────── */

export async function getInstitutionHeader(viewer: Viewer) {
  const db = await getDb();
  const [inst] = await db
    .select({ name: s.institutions.name, shortName: s.institutions.shortName, phone: s.institutions.phone })
    .from(s.institutions)
    .where(eq(s.institutions.id, viewer.tenantId));
  return inst;
}

export async function getCurrentAcademicYear(db: DB, tenantId: string) {
  const [ay] = await db
    .select()
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, tenantId), eq(s.academicYears.isCurrent, true)))
    .limit(1);
  return ay ?? null;
}

export async function getRegistrationContext(viewer: Viewer): Promise<RegistrationContext & { academicYear: string | null }> {
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  const courses = await db
    .select({ id: s.courses.id, code: s.courses.code, name: s.courses.name, durationYears: s.courses.durationYears })
    .from(s.courses)
    .where(and(eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)))
    .orderBy(asc(s.courses.name));
  const classGroups = ay
    ? await db
        .select({
          id: s.classGroups.id,
          code: s.classGroups.code,
          courseId: s.classGroups.courseId,
          yearOfStudy: s.classGroups.yearOfStudy,
          regime: s.classGroups.regime,
        })
        .from(s.classGroups)
        .where(
          and(
            eq(s.classGroups.tenantId, viewer.tenantId),
            eq(s.classGroups.academicYearId, ay.id),
            courseInScope(viewer, s.classGroups.courseId),
          ),
        )
        .orderBy(asc(s.classGroups.code))
    : [];
  return { currentYear: Number(todayInLuanda().slice(0, 4)), courses, classGroups, academicYear: ay?.label ?? null };
}

/* ───────────── Registration ───────────── */

export type RegisteredStudent = {
  studentId: string;
  fullName: string;
  studentNumber: string;
  email: string;
  course: string;
  classCode: string | null;
  yearOfStudy: number;
  activationCode: string;
  activationExpiresAt: Date;
  invoicesCreated: number;
  disciplinesEnrolled: number;
};

/** Find rows whose BI or student number already exists (in the database or earlier in the batch). */
async function findDuplicates(db: DB, tenantId: string, rows: StudentRegistration[]) {
  const errors: { index: number; errors: FieldErrors }[] = [];
  const bis = rows.map((r) => r.biNumber);
  const numbers = rows.map((r) => r.studentNumber).filter((n): n is string => !!n);
  const existingBi = new Set(
    bis.length
      ? (
          await db
            .select({ bi: s.users.biNumber })
            .from(s.users)
            .where(and(eq(s.users.tenantId, tenantId), inArray(s.users.biNumber, bis)))
        ).map((r) => r.bi)
      : [],
  );
  const existingNumbers = new Set(
    numbers.length
      ? (
          await db
            .select({ n: s.students.studentNumber })
            .from(s.students)
            .where(and(eq(s.students.tenantId, tenantId), inArray(s.students.studentNumber, numbers)))
        ).map((r) => r.n)
      : [],
  );
  const seenBi = new Set<string>();
  const seenNumber = new Set<string>();
  rows.forEach((r, index) => {
    const e: FieldErrors = {};
    if (existingBi.has(r.biNumber)) e.bi = "Já existe um estudante ou funcionário com este BI.";
    else if (seenBi.has(r.biNumber)) e.bi = "BI repetido no ficheiro.";
    if (r.studentNumber) {
      if (existingNumbers.has(r.studentNumber)) e.numero = "Este n.º de estudante já existe.";
      else if (seenNumber.has(r.studentNumber)) e.numero = "N.º de estudante repetido no ficheiro.";
      seenNumber.add(r.studentNumber);
    }
    seenBi.add(r.biNumber);
    if (Object.keys(e).length) errors.push({ index, errors: e });
  });
  return errors;
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function nextStudentNumber(tx: Tx, tenantId: string, admissionYear: number) {
  const name = `student_number:${admissionYear}`;
  const pattern = `^${admissionYear}[0-9]{4}$`;
  await tx.execute(sql`
    insert into counters (tenant_id, name, value)
    values (${tenantId}, ${name}, (
      select coalesce(max(substring(student_number from 5)::int), 0)
      from students where tenant_id = ${tenantId} and student_number ~ ${pattern}
    ))
    on conflict (tenant_id, name) do nothing`);
  // Skip numbers already taken (e.g. imported from a previous system).
  for (;;) {
    const [{ value }] = await tx
      .update(s.counters)
      .set({ value: sql`${s.counters.value} + 1` })
      .where(and(eq(s.counters.tenantId, tenantId), eq(s.counters.name, name)))
      .returning({ value: s.counters.value });
    const candidate = `${admissionYear}${String(value).padStart(4, "0")}`;
    const [taken] = await tx
      .select({ id: s.students.id })
      .from(s.students)
      .where(and(eq(s.students.tenantId, tenantId), eq(s.students.studentNumber, candidate)));
    if (!taken) return candidate;
  }
}

async function uniqueEmail(tx: Tx, tenantId: string, fullName: string, domain: string, taken: Set<string>) {
  const local = emailLocalPart(fullName) || "estudante";
  const existing = new Set(
    (
      await tx
        .select({ email: s.users.email })
        .from(s.users)
        .where(and(eq(s.users.tenantId, tenantId), like(s.users.email, `${local}%@${domain}`)))
    ).map((r) => r.email),
  );
  for (let i = 1; ; i++) {
    const email = `${local}${i === 1 ? "" : i}@${domain}`;
    if (!existing.has(email) && !taken.has(email)) {
      taken.add(email);
      return email;
    }
  }
}

export async function createActivation(tx: Tx, tenantId: string, userId: string, createdBy: string) {
  const code = generateActivationCode();
  const expiresAt = new Date(Date.now() + ACTIVATION_HOURS * 3_600_000);
  await tx
    .update(s.accountActivations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(s.accountActivations.tenantId, tenantId),
        eq(s.accountActivations.userId, userId),
        isNull(s.accountActivations.usedAt),
        isNull(s.accountActivations.revokedAt),
      ),
    );
  await tx.insert(s.accountActivations).values({
    tenantId,
    userId,
    codeHash: hashCode(tenantId, code),
    expiresAt,
    createdBy,
  });
  return { code, expiresAt };
}

/**
 * A year's charges from the course's fee plan: the matrícula, then one propina
 * per month of the plan from this month on (earlier months are not charged).
 * References are unique per student and year (matrícula) or month (propina).
 */
export function feeInvoices(o: {
  tenantId: string;
  studentId: string;
  studentNumber: string;
  ay: { id: string; label: string };
  plan: typeof s.feePlans.$inferSelect;
  thisMonth: string;
  enrollmentDue: string;
}): (typeof s.invoices.$inferInsert)[] {
  const { tenantId, studentId, studentNumber, ay, plan } = o;
  const invoices: (typeof s.invoices.$inferInsert)[] = [
    {
      tenantId,
      studentId,
      academicYearId: ay.id,
      kind: "matricula",
      description: `Matrícula ${ay.label}`,
      reference: `M${ay.label.slice(0, 4)}${studentNumber}`,
      amountCents: plan.enrollmentFeeCents,
      dueDate: o.enrollmentDue,
    },
  ];
  const [fy, fm] = plan.firstMonth.split("-").map(Number);
  for (let i = 0; i < plan.instalments; i++) {
    const y = fy + Math.floor((fm - 1 + i) / 12);
    const m = ((fm - 1 + i) % 12) + 1;
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    if (ym < o.thisMonth) continue;
    invoices.push({
      tenantId,
      studentId,
      academicYearId: ay.id,
      kind: "propina",
      description: `Propina — ${MONTHS[m - 1]} ${y}`,
      reference: `P${ym.replace("-", "")}${studentNumber}`,
      amountCents: plan.monthlyFeeCents,
      dueDate: `${ym}-${String(Math.min(plan.dueDay, 28)).padStart(2, "0")}`,
    });
  }
  return invoices;
}

/**
 * Register students in one transaction: all rows are saved, or none.
 * Creates the user (no password), student record, annual enrollment,
 * discipline enrollments for the turma, invoices from the fee plan
 * (when `generateFees`) and an activation code.
 */
export async function registerStudents(
  viewer: Viewer,
  rows: StudentRegistration[],
  opts: { generateFees: boolean },
): Promise<RegisteredStudent[]> {
  assertRegistrar(viewer);
  if (rows.length === 0) throw new RegistrationError("Não há estudantes para registar.");
  const db = await getDb();
  const tenantId = viewer.tenantId;

  const duplicates = await findDuplicates(db, tenantId, rows);
  if (duplicates.length) throw new RegistrationError("Há estudantes repetidos.", duplicates);

  const ay = await getCurrentAcademicYear(db, tenantId);
  if (!ay) throw new RegistrationError("Defina o ano lectivo actual antes de registar estudantes.");

  const [inst] = await db.select().from(s.institutions).where(eq(s.institutions.id, tenantId));
  const domain = inst.emailDomain ?? inst.email?.split("@")[1] ?? `${inst.slug}.ao`;

  const courses = new Map(
    // Only courses inside the registrar's âmbito: others read as unknown.
    (await db.select().from(s.courses).where(and(eq(s.courses.tenantId, tenantId), courseInScope(viewer, s.courses.id)))).map((c) => [
      c.id,
      c,
    ]),
  );
  const classGroups = new Map(
    (
      await db
        .select()
        .from(s.classGroups)
        .where(and(eq(s.classGroups.tenantId, tenantId), eq(s.classGroups.academicYearId, ay.id)))
    ).map((c) => [c.id, c]),
  );
  const plans = new Map(
    (
      await db
        .select()
        .from(s.feePlans)
        .where(and(eq(s.feePlans.tenantId, tenantId), eq(s.feePlans.academicYearId, ay.id)))
    ).map((p) => [p.courseId, p]),
  );
  const offeringsByGroup = new Map<string, string[]>();
  for (const o of await db
    .select({ id: s.offerings.id, classGroupId: s.offerings.classGroupId })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(and(eq(s.offerings.tenantId, tenantId), eq(s.semesters.academicYearId, ay.id)))) {
    offeringsByGroup.set(o.classGroupId, [...(offeringsByGroup.get(o.classGroupId) ?? []), o.id]);
  }

  const today = todayInLuanda();
  const thisMonth = today.slice(0, 7);
  const enrollmentDue = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const takenEmails = new Set<string>();

  return db.transaction(async (tx) => {
    const results: RegisteredStudent[] = [];
    const enrolledIn = new Map<string, number>(); // offering → students added here
    for (const r of rows) {
      const course = courses.get(r.courseId);
      if (!course) throw new RegistrationError("Curso desconhecido.");
      const group = r.classGroupId ? classGroups.get(r.classGroupId) : undefined;
      if (r.classGroupId && (!group || group.courseId !== course.id)) {
        throw new RegistrationError("Turma inválida para este curso.");
      }

      const studentNumber = r.studentNumber ?? (await nextStudentNumber(tx, tenantId, r.admissionYear));
      const email = await uniqueEmail(tx, tenantId, r.fullName, domain, takenEmails);

      const [user] = await tx
        .insert(s.users)
        .values({
          tenantId,
          email,
          passwordHash: null,
          personalEmail: r.personalEmail,
          fullName: r.fullName,
          role: "student",
          phone: r.phone,
          biNumber: r.biNumber,
          nif: r.biNumber, // the NIF of an individual is the BI number
          birthDate: r.birthDate,
          gender: r.gender,
          province: r.province,
          municipality: r.municipality,
          neighbourhood: r.neighbourhood,
          street: r.street,
        })
        .returning();

      const [student] = await tx
        .insert(s.students)
        .values({
          tenantId,
          userId: user.id,
          studentNumber,
          courseId: course.id,
          classGroupId: group?.id ?? null,
          currentYearOfStudy: r.yearOfStudy,
          regime: r.regime,
          status: "matriculado",
          admissionYear: r.admissionYear,
          registeredBy: viewer.userId,
        })
        .returning();

      await tx.insert(s.enrollments).values({
        tenantId,
        studentId: student.id,
        academicYearId: ay.id,
        yearOfStudy: r.yearOfStudy,
        status: "matriculado",
      });

      const offeringIds = group ? (offeringsByGroup.get(group.id) ?? []) : [];
      if (offeringIds.length) {
        await tx
          .insert(s.offeringEnrollments)
          .values(offeringIds.map((offeringId) => ({ tenantId, offeringId, studentId: student.id })));
        for (const id of offeringIds) enrolledIn.set(id, (enrolledIn.get(id) ?? 0) + 1);
      }

      let invoicesCreated = 0;
      const plan = plans.get(course.id);
      if (opts.generateFees && plan) {
        const invoices = feeInvoices({ tenantId, studentId: student.id, studentNumber, ay, plan, thisMonth, enrollmentDue });
        await tx.insert(s.invoices).values(invoices);
        invoicesCreated = invoices.length;
      }

      const activation = await createActivation(tx, tenantId, user.id, viewer.userId);
      await tx.insert(s.notifications).values({
        tenantId,
        userId: user.id,
        kind: "academico",
        title: `Bem-vindo(a) à ${inst.shortName}`,
        body: `A sua matrícula em ${course.name} (${ay.label}) está registada. O seu n.º de estudante é ${studentNumber}.`,
        href: "/estudante/perfil",
      });

      await recordAudit(
        {
          tenantId,
          actorUserId: viewer.userId,
          action: "estudante.registado",
          entityType: "estudante",
          entityId: student.id,
          summary: `Registou ${r.fullName} (${studentNumber}) em ${course.name}`,
          metadata: { studentNumber, invoices: invoicesCreated, viaImport: rows.length > 1 },
        },
        tx,
      );

      results.push({
        studentId: student.id,
        fullName: r.fullName,
        studentNumber,
        email,
        course: course.name,
        classCode: group?.code ?? null,
        yearOfStudy: r.yearOfStudy,
        activationCode: activation.code,
        activationExpiresAt: activation.expiresAt,
        invoicesCreated,
        disciplinesEnrolled: offeringIds.length,
      });
    }
    // Rooms these students no longer fit in: the timetable's keepers are told.
    await notifyOutgrownRooms(tx, tenantId, enrolledIn);
    return results;
  });
}

/* ───────────── Spreadsheet import ───────────── */

export type ImportPreviewRow = {
  line: number; // line in the file, counting the header as line 1
  input: StudentRowInput;
  errors: FieldErrors | null;
  data: StudentRegistration | null;
};

export async function previewImport(viewer: Viewer, csvText: string) {
  assertRegistrar(viewer);
  const ctx = await getRegistrationContext(viewer);
  const { inputs, missing, unknown } = csvToRows(csvText);
  const rows: ImportPreviewRow[] = inputs.map((input, i) => {
    const r = validateStudentRow(input, ctx);
    return { line: i + 2, input, errors: r.ok ? null : r.errors, data: r.ok ? r.data : null };
  });
  const valid = rows.filter((r) => r.data);
  const dupes = await findDuplicates(
    await getDb(),
    viewer.tenantId,
    valid.map((r) => r.data!),
  );
  for (const d of dupes) {
    const row = valid[d.index];
    row.errors = { ...row.errors, ...d.errors };
    row.data = null;
  }
  return { missing, unknown, rows, validCount: rows.filter((r) => r.data).length };
}

/* ───────────── Activation ───────────── */

export async function reissueActivation(viewer: Viewer, studentId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const [row] = await db
    .select({ userId: s.students.userId, name: s.users.fullName })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!row) throw new RegistrationError("Estudante não encontrado.");
  return db.transaction(async (tx) => {
    const result = await createActivation(tx, viewer.tenantId, row.userId, viewer.userId);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "acesso.codigo",
        entityType: "utilizador",
        entityId: row.userId,
        summary: `Gerou um novo código de acesso para ${row.name}`,
      },
      tx,
    );
    return result;
  });
}

export type ActivationInput = {
  identifier: string; // n.º de estudante or institutional email
  biNumber: string;
  code: string;
  password: string;
  passwordConfirm: string;
};

const GENERIC = "Os dados não correspondem. Confirme o n.º de estudante (ou email), o BI e o código.";

/**
 * Exchange an activation code for a password. Returns the user to sign in.
 * Errors are deliberately generic until the BI matches, so the form can't be
 * used to discover accounts. Each wrong attempt counts against the code.
 */
export async function activateAccount(
  tenantSlug: string,
  input: ActivationInput,
): Promise<
  // `guess`: the details did not match an account; counts towards throttling.
  { ok: true; userId: string; tenantId: string } | { ok: false; error: string; guess?: true }
> {
  const code = normalizeActivationCode(input.code);
  const identifier = input.identifier.trim().toLowerCase();
  const bi = input.biNumber.trim().toUpperCase().replace(/\s/g, "");
  if (!code || !identifier || !bi) return { ok: false, error: "Preencha o n.º de estudante, o BI e o código." };
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `A palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.` };
  }
  if (input.password !== input.passwordConfirm) return { ok: false, error: "As palavras-passe não coincidem." };

  const db = await getDb();
  const [inst] = await db.select({ id: s.institutions.id }).from(s.institutions).where(eq(s.institutions.slug, tenantSlug));
  if (!inst) return { ok: false, error: GENERIC, guess: true };

  const [user] = await db
    .select({ id: s.users.id, bi: s.users.biNumber, number: s.students.studentNumber })
    .from(s.users)
    .leftJoin(s.students, eq(s.students.userId, s.users.id))
    .where(
      and(eq(s.users.tenantId, inst.id), or(eq(s.users.email, identifier), eq(s.students.studentNumber, identifier))),
    )
    .limit(1);
  if (!user) return { ok: false, error: GENERIC, guess: true };

  const [activation] = await db
    .select()
    .from(s.accountActivations)
    .where(
      and(
        eq(s.accountActivations.tenantId, inst.id),
        eq(s.accountActivations.userId, user.id),
        isNull(s.accountActivations.usedAt),
        isNull(s.accountActivations.revokedAt),
      ),
    )
    .orderBy(desc(s.accountActivations.createdAt))
    .limit(1);

  const fail = async () => {
    if (activation) {
      await db
        .update(s.accountActivations)
        .set({ failedAttempts: sql`${s.accountActivations.failedAttempts} + 1` })
        .where(eq(s.accountActivations.id, activation.id));
    }
    return { ok: false as const, error: GENERIC, guess: true as const };
  };

  if (user.bi !== bi) return fail();
  if (!activation || activation.expiresAt < new Date()) {
    return { ok: false, error: "Não há um código válido para esta conta (expirou ou já foi usado). Peça um novo na secretaria." };
  }
  if (activation.failedAttempts >= ACTIVATION_MAX_ATTEMPTS) {
    return { ok: false, error: "Este código foi bloqueado após várias tentativas erradas. Peça um novo na secretaria." };
  }
  if (activation.codeHash !== hashCode(inst.id, code)) return fail();
  if (fold(input.password) === fold(bi) || input.password === user.number) {
    return { ok: false, error: "Escolha uma palavra-passe diferente do BI e do n.º de estudante." };
  }

  const passwordHash = await hashPassword(input.password);
  await db.transaction(async (tx) => {
    await tx.update(s.users).set({ passwordHash }).where(eq(s.users.id, user.id));
    await tx.update(s.accountActivations).set({ usedAt: new Date() }).where(eq(s.accountActivations.id, activation.id));
    await tx.delete(s.sessions).where(eq(s.sessions.userId, user.id)); // sign out old sessions after a reset
    await recordAudit(
      {
        tenantId: inst.id,
        actorUserId: user.id,
        action: "auth.activacao",
        entityType: "utilizador",
        entityId: user.id,
        summary: "Activou a conta e escolheu a palavra-passe",
      },
      tx,
    );
  });
  return { ok: true, userId: user.id, tenantId: inst.id };
}

/* ───────────── Read models for the Secretaria ───────────── */

/** Students per page in the Secretaria's list. */
export const STUDENTS_PER_PAGE = 50;

export type StudentFilter = "todos" | "por_activar" | "por_renovar" | "sem_precedencia" | "inactivos";

/**
 * The Secretaria's list of students, newest first, a page at a time.
 * "por_renovar": an active matrícula with no enrolment in the current academic year.
 * "sem_precedencia": taking a disciplina whose precedence they don't meet (see precedences).
 */
export async function listStudents(viewer: Viewer, opts: { q?: string; filter?: StudentFilter; page?: number } = {}) {
  assertRegistrar(viewer);
  const db = await getDb();
  const term = (opts.q ?? "").trim();
  const filter = opts.filter ?? "todos";
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const [year] = await db
    .select({ id: s.academicYears.id, label: s.academicYears.label })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, viewer.tenantId), eq(s.academicYears.isCurrent, true)));
  const active = inArray(s.students.status, ["matriculado", "inscrito"]);
  const where = and(
    eq(s.students.tenantId, viewer.tenantId),
    courseInScope(viewer, s.students.courseId),
    term
      ? or(
          ilike(s.users.fullName, `%${term}%`),
          ilike(s.students.studentNumber, `${term}%`),
          ilike(s.users.biNumber, `${term}%`),
        )
      : undefined,
    filter === "por_activar" ? isNull(s.users.passwordHash) : undefined,
    filter === "por_renovar"
      ? year
        ? and(active, sql`not exists (select 1 from ${s.enrollments} e where e.student_id = ${s.students.id} and e.academic_year_id = ${year.id})`)
        : sql`false`
      : undefined,
    filter === "sem_precedencia" ? and(active, lacksPrecedence(s.students.id)) : undefined,
    filter === "inactivos" ? not(active) : undefined,
  );
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        studentId: s.students.id,
        studentNumber: s.students.studentNumber,
        fullName: s.users.fullName,
        biNumber: s.users.biNumber,
        course: s.courses.name,
        yearOfStudy: s.students.currentYearOfStudy,
        classCode: s.classGroups.code,
        status: s.students.status,
        activated: sql<boolean>`${s.users.passwordHash} is not null`,
        registeredAt: s.students.registeredAt,
      })
      .from(s.students)
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
      .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
      .where(where)
      .orderBy(desc(s.students.registeredAt), asc(s.users.fullName), asc(s.students.id))
      .limit(STUDENTS_PER_PAGE)
      .offset((page - 1) * STUDENTS_PER_PAGE),
    db
      .select({ total: count() })
      .from(s.students)
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .where(where),
  ]);
  return { rows, total, page, perPage: STUDENTS_PER_PAGE, academicYear: year?.label ?? null };
}

export async function getStudentForSecretaria(viewer: Viewer, studentId: string) {
  assertRegistrar(viewer);
  const db = await getDb();
  const [row] = await db
    .select({
      student: s.students,
      user: s.users,
      course: s.courses.name,
      classCode: s.classGroups.code,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!row) return null;

  const [activation] = await db
    .select()
    .from(s.accountActivations)
    .where(and(eq(s.accountActivations.tenantId, viewer.tenantId), eq(s.accountActivations.userId, row.user.id)))
    .orderBy(desc(s.accountActivations.createdAt))
    .limit(1);

  const [{ disciplines }] = await db
    .select({ disciplines: sql<number>`count(*)::int` })
    .from(s.offeringEnrollments)
    .where(and(eq(s.offeringEnrollments.tenantId, viewer.tenantId), eq(s.offeringEnrollments.studentId, studentId)));

  const [fees] = await db
    .select({
      invoices: sql<number>`count(*)::int`,
      total: sql<number>`coalesce(sum(${s.invoices.amountCents}), 0)::bigint`.mapWith(Number),
    })
    .from(s.invoices)
    .where(and(eq(s.invoices.tenantId, viewer.tenantId), eq(s.invoices.studentId, studentId), ne(s.invoices.status, "anulada")));

  const [registrar] = row.student.registeredBy
    ? await db.select({ name: s.users.fullName }).from(s.users).where(eq(s.users.id, row.student.registeredBy))
    : [];

  const { passwordHash, ...user } = row.user;
  return {
    ...row,
    user,
    activated: passwordHash !== null,
    activation: activation ?? null,
    disciplines,
    fees,
    registeredByName: registrar?.name ?? null,
  };
}

/* ───────────── Fee plans ───────────── */

export async function listFeePlans(viewer: Viewer) {
  // Read by the fee-plan editor, and by registration (to issue fees).
  if (!canAny(viewer, ["propinas.editar", "estudantes.registar"])) throw new RegistrationError("Sem permissão.");
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) return { academicYear: null, rows: [], resitDefaults: { recurso: 0, especial: 0 } };
  const [inst] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, viewer.tenantId));
  const resitDefaults = { recurso: inst?.settings.recursoFeeCents ?? 0, especial: inst?.settings.especialFeeCents ?? 0 };
  const rows = await db
    .select({ courseId: s.courses.id, code: s.courses.code, course: s.courses.name, plan: s.feePlans })
    .from(s.courses)
    .leftJoin(
      s.feePlans,
      and(eq(s.feePlans.courseId, s.courses.id), eq(s.feePlans.academicYearId, ay.id)),
    )
    .where(and(eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)))
    .orderBy(asc(s.courses.name));
  return { academicYear: ay, rows, resitDefaults };
}

export async function saveFeePlan(
  viewer: Viewer,
  input: {
    courseId: string;
    enrollmentFeeCents: number;
    monthlyFeeCents: number;
    firstMonth: string;
    instalments: number;
    dueDay: number;
    /** This course's resit fees; null = the university's. */
    recursoFeeCents?: number | null;
    especialFeeCents?: number | null;
  },
) {
  if (!can(viewer, "propinas.editar")) throw new RegistrationError("Sem permissão.");
  const db = await getDb();
  const ay = await getCurrentAcademicYear(db, viewer.tenantId);
  if (!ay) throw new RegistrationError("Não há ano lectivo actual.");
  const [course] = await db
    .select({ id: s.courses.id, name: s.courses.name })
    .from(s.courses)
    .where(and(eq(s.courses.id, input.courseId), eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)));
  if (!course) throw new RegistrationError("Curso não encontrado.");
  await db
    .insert(s.feePlans)
    .values({ ...input, tenantId: viewer.tenantId, academicYearId: ay.id })
    .onConflictDoUpdate({
      target: [s.feePlans.tenantId, s.feePlans.courseId, s.feePlans.academicYearId],
      set: { ...input, updatedAt: new Date() },
    });
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "propinas.plano",
    entityType: "curso",
    entityId: course.id,
    summary: `Alterou o plano de propinas de ${course.name} (${ay.label})`,
    metadata: input,
  });
}
