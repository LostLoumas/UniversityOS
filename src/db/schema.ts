/**
 * UniversityOS — tenant-aware schema.
 *
 * Every institutional table carries `tenant_id` (the university). All reads and
 * writes go through the data-access layer in `src/lib/dal`, which always scopes
 * queries by the tenant of the signed-in user. Composite indexes start with
 * `tenant_id` so a future move to per-tenant Row-Level Security or sharding does
 * not need a schema rewrite.
 */
import { sql } from "drizzle-orm";
import type { DocumentContent, DocumentModel } from "@/lib/documents";
import type { GradingRules } from "@/lib/grading";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  integer,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
/** Raw bytes (bytea): PGlite and node-postgres both hand back a Uint8Array (a Buffer is one). */
const bytes = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => institutions.id, { onDelete: "cascade" });
const grade = (name: string) =>
  numeric(name, { precision: 5, scale: 2, mode: "number" });

/* ─────────────────────────── Enums ─────────────────────────── */

export const userRole = pgEnum("user_role", [
  "student",
  "lecturer",
  "academic_admin", // Secretaria / Direcção Académica: valida e publica pautas
  "finance", // Tesouraria
  "institution_admin",
]);

export const studyRegime = pgEnum("study_regime", [
  "regular", // Diurno
  "pos_laboral",
  "fim_de_semana",
]);

export const enrollmentStatus = pgEnum("enrollment_status", [
  "matriculado",
  "inscrito",
  "suspenso",
  "anulado",
  "concluido",
]);

export const assessmentEpoch = pgEnum("assessment_epoch", [
  "normal",
  "recurso",
  "especial",
]);

/** Ciclo de vida de uma pauta. Students only ever see `publicada`. */
export const gradeSheetStatus = pgEnum("grade_sheet_status", [
  "rascunho", // docente a lançar notas
  "submetida", // enviada para validação
  "validada", // validada pela área académica
  "publicada", // visível aos estudantes
  "devolvida", // devolvida ao docente para correcção
]);

export const gradeResult = pgEnum("grade_result", [
  "pendente",
  "aprovado",
  "reprovado",
  "dispensado",
  "excluido", // não admitido a exame
  "faltou",
]);

export const invoiceKind = pgEnum("invoice_kind", [
  "propina",
  "matricula",
  "inscricao",
  "emolumento",
  "multa",
]);

export const invoiceStatus = pgEnum("invoice_status", [
  "pendente",
  "parcial",
  "paga",
  "anulada",
]);

export const paymentMethod = pgEnum("payment_method", [
  "multicaixa_express",
  "referencia_multicaixa",
  "transferencia",
  "tpa",
  "numerario",
  "deposito",
]);

/** A payment is never deleted: a mistake is reversed (anulada) with a reason. */
export const paymentStatus = pgEnum("payment_status", ["valida", "anulada"]);

export const attendanceStatus = pgEnum("attendance_status", [
  "presente",
  "falta",
  "justificada",
  "atraso",
]);

/** A lesson's roll call: kept as a draft until the docente submits it. */
export const attendanceSessionStatus = pgEnum("attendance_session_status", ["rascunho", "submetida"]);

/** A student's request to have an absence justified, and its review. */
export const justificationStatus = pgEnum("justification_status", ["pendente", "aceite", "recusada"]);

export const documentStatus = pgEnum("document_status", [
  "solicitado",
  "em_processamento",
  "disponivel",
  "levantado",
  "recusado",
  "anulado",
]);

/* ─────────────────────────── Tenant ─────────────────────────── */

export type InstitutionSettings = {
  /** How classmates appear on a published pauta. */
  pautaVisibility: "nome" | "numero" | "apenas_proprio";
  /** Days before the due date when students are reminded to pay. 0 = no reminders. */
  paymentReminderDays: number;
  /** Late fee, in percent of a propina paid after its due date. 0 = no late fees. */
  lateFeePercent: number;
  /**
   * Late fees apply only to propinas due on or after this date (YYYY-MM-DD),
   * so turning them on never fines old debts retroactively. Null = off.
   */
  lateFeeFrom?: string | null;
  /** Minimum attendance, in percent, to sit the exam. Missing = 75. */
  attendanceMinPercent?: number;
  /** Students below this percentage are warned before they reach the minimum. Missing = 85. */
  attendanceWarningPercent?: number;
  /** This many late arrivals count as one absence; 0 = late arrivals never count. Missing = 3. */
  attendanceLatesPerAbsence?: number;
  /** Days after submitting a lesson during which its docente may still correct it. Missing = 7. */
  attendanceEditDays?: number;
  /** One invigilator (the discipline's docente included) for every this many students in a test; 0 = not checked. Missing = 40. */
  studentsPerInvigilator?: number;
  /** Disciplinas em atraso a student may carry and still move up a year at renewal. Missing = 2. */
  maxOwedToProgress?: number;
  /** Credits of the disciplinas em atraso a student may carry and still move up (src/lib/progression.ts). Missing = 12. */
  maxOwedCreditsToProgress?: number;
  /** What the suggested year counts: disciplinas em atraso, their credits, or both limits at once. Missing = disciplinas. */
  progressionBy?: "disciplinas" | "creditos" | "ambos";
  /** Taxa de exame de recurso per disciplina, in cêntimos (src/lib/recurso-fee.ts), charged when the recurso pauta opens. Missing or 0 = none. A course's fee plan may set its own. */
  recursoFeeCents?: number;
  /** The same for the época especial, charged on admission. Missing or 0 = none. */
  especialFeeCents?: number;
  /** Only students who have paid (or been let off) the fee may have an exam grade entered; the others only an absence. Missing = false. */
  resitFeeRequired?: boolean;
  /** Kinds of charge taken only in full, never in part (src/lib/finance.ts). Missing or empty = any part is accepted. */
  fullPaymentKinds?: ("propina" | "matricula" | "inscricao" | "emolumento" | "multa")[];
  /** Where students pay by transfer, deposit or Multicaixa Express (src/lib/bank.ts). Missing or empty = ask at the Tesouraria. */
  bankAccounts?: { bank: string; iban: string; holder: string }[];
};

export const institutions = pgTable("institutions", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
  nif: text("nif"),
  email: text("email"),
  phone: text("phone"),
  website: text("website"),
  /** Domain for institutional student emails, e.g. "unipalanca.ao". */
  emailDomain: text("email_domain"),
  province: text("province"),
  municipality: text("municipality"),
  address: text("address"),
  locale: text("locale").notNull().default("pt-AO"),
  currency: text("currency").notNull().default("AOA"),
  timezone: text("timezone").notNull().default("Africa/Luanda"),
  settings: jsonb("settings")
    .$type<InstitutionSettings>()
    .notNull()
    .default(
      sql`'{"pautaVisibility":"numero","paymentReminderDays":5,"lateFeePercent":10}'::jsonb`,
    ),
  createdAt: createdAt(),
});

/**
 * Regulamento de avaliação. Each university (and optionally each course or
 * discipline) defines its own scale, pass mark, weights and admission rules.
 */
export const gradingSchemes = pgTable(
  "grading_schemes",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    scaleMin: grade("scale_min").notNull().default(0),
    scaleMax: grade("scale_max").notNull().default(20),
    passMark: grade("pass_mark").notNull().default(10),
    /** Percent weight of avaliação contínua in the final grade. */
    continuousWeight: smallint("continuous_weight").notNull().default(50),
    /** Percent weight of the exam in the final grade. */
    examWeight: smallint("exam_weight").notNull().default(50),
    /** Minimum continuous grade to sit the exam. Null = always admitted. */
    examAdmissionMin: grade("exam_admission_min"),
    /** Continuous grade that exempts from exam (dispensa). Null = no exemption. */
    exemptionMin: grade("exemption_min"),
    /** Minimum exam grade required to pass regardless of average. */
    examMin: grade("exam_min"),
    rounding: text("rounding")
      .$type<"half_up" | "floor" | "none">()
      .notNull()
      .default("half_up"),
    decimals: smallint("decimals").notNull().default(0),
    /** Final grade in a recurso or especial exam: see GradingRules.resitRule. */
    resitRule: text("resit_rule").$type<"exame" | "ponderada">().notNull().default("exame"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("grading_schemes_tenant_idx").on(t.tenantId)],
);

/* ─────────────────────── Academic structure ─────────────────────── */

export const faculties = pgTable(
  "faculties",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("faculties_tenant_code_uq").on(t.tenantId, t.code)],
);

export const departments = pgTable(
  "departments",
  {
    id: id(),
    tenantId: tenantId(),
    facultyId: uuid("faculty_id")
      .notNull()
      .references(() => faculties.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("departments_tenant_code_uq").on(t.tenantId, t.code)],
);

export const courses = pgTable(
  "courses",
  {
    id: id(),
    tenantId: tenantId(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    degree: text("degree").notNull().default("Licenciatura"),
    durationYears: smallint("duration_years").notNull().default(4),
    gradingSchemeId: uuid("grading_scheme_id").references(
      () => gradingSchemes.id,
    ),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("courses_tenant_code_uq").on(t.tenantId, t.code)],
);

export const academicYears = pgTable(
  "academic_years",
  {
    id: id(),
    tenantId: tenantId(),
    label: text("label").notNull(), // "2026/2027"
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
  },
  (t) => [uniqueIndex("academic_years_tenant_label_uq").on(t.tenantId, t.label)],
);

export const semesters = pgTable(
  "semesters",
  {
    id: id(),
    tenantId: tenantId(),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id),
    number: smallint("number").notNull(),
    label: text("label").notNull(), // "1.º Semestre"
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
  },
  (t) => [index("semesters_tenant_idx").on(t.tenantId, t.academicYearId)],
);

/** Plano curricular: a disciplina as defined in the course curriculum. */
export const disciplines = pgTable(
  "disciplines",
  {
    id: id(),
    tenantId: tenantId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    yearOfStudy: smallint("year_of_study").notNull(),
    semesterNumber: smallint("semester_number").notNull(),
    credits: smallint("credits").notNull().default(6),
    workloadHours: smallint("workload_hours").notNull().default(60),
    gradingSchemeId: uuid("grading_scheme_id").references(
      () => gradingSchemes.id,
    ),
  },
  (t) => [uniqueIndex("disciplines_tenant_code_uq").on(t.tenantId, t.code)],
);

/**
 * Precedência: a disciplina a student may only take once another of the same
 * course, earlier in the plano curricular, is passed (or still being taken).
 */
export const disciplinePrecedences = pgTable(
  "discipline_precedences",
  {
    id: id(),
    tenantId: tenantId(),
    disciplineId: uuid("discipline_id")
      .notNull()
      .references(() => disciplines.id, { onDelete: "cascade" }),
    requiresId: uuid("requires_id")
      .notNull()
      .references(() => disciplines.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("discipline_precedences_uq").on(t.disciplineId, t.requiresId),
    index("discipline_precedences_requires_idx").on(t.requiresId),
    check("discipline_precedences_self_chk", sql`${t.disciplineId} <> ${t.requiresId}`),
  ],
);

/**
 * A student let into a disciplina without its precedências, by the
 * Secretaria with a reason (dispensa de precedência): an equivalence from a
 * transfer, a decision of the direcção. Holds for that disciplina until revoked.
 */
export const precedenceWaivers = pgTable(
  "precedence_waivers",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    disciplineId: uuid("discipline_id")
      .notNull()
      .references(() => disciplines.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    grantedBy: uuid("granted_by")
      .notNull()
      .references(() => users.id),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("precedence_waivers_active_uq").on(t.studentId, t.disciplineId).where(sql`${t.revokedAt} is null`),
    index("precedence_waivers_tenant_idx").on(t.tenantId, t.studentId),
    check("precedence_waivers_reason_chk", sql`length(trim(${t.reason})) >= 5`),
  ],
);

/** Turma: a cohort of students of one course, year and regime. */
export const classGroups = pgTable(
  "class_groups",
  {
    id: id(),
    tenantId: tenantId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id),
    yearOfStudy: smallint("year_of_study").notNull(),
    code: text("code").notNull(), // "EI2-M1"
    regime: studyRegime("regime").notNull().default("regular"),
    shift: text("shift").$type<"manha" | "tarde" | "noite">().notNull(),
  },
  (t) => [index("class_groups_tenant_idx").on(t.tenantId, t.academicYearId)],
);

/* ─────────────────────────── People ─────────────────────────── */

export const users = pgTable(
  "users",
  {
    id: id(),
    tenantId: tenantId(),
    email: text("email").notNull(),
    /** Null until the user activates the account with a one-time code. */
    passwordHash: text("password_hash"),
    personalEmail: text("personal_email"),
    fullName: text("full_name").notNull(),
    role: userRole("role").notNull(),
    phone: text("phone"), // E.164, +244…
    /** Bilhete de Identidade, e.g. 006543210LA041 */
    biNumber: text("bi_number"),
    nif: text("nif"),
    birthDate: date("birth_date"),
    gender: text("gender").$type<"M" | "F">(),
    province: text("province"),
    municipality: text("municipality"),
    neighbourhood: text("neighbourhood"), // Bairro / Comuna
    street: text("street"),
    /** Suspended users cannot sign in; their sessions are ended on suspension. */
    status: text("status").$type<"activo" | "suspenso">().notNull().default("activo"),
    /** Permissions granted on top of the role defaults (see src/lib/permissions.ts). */
    grants: jsonb("grants").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /**
     * Âmbito: limits the person's pauta, registration and fee-plan permissions
     * to one faculty or one course. Both null = the whole university.
     */
    scopeFacultyId: uuid("scope_faculty_id").references(() => faculties.id),
    scopeCourseId: uuid("scope_course_id").references(() => courses.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("users_single_scope", sql`${t.scopeFacultyId} is null or ${t.scopeCourseId} is null`),
    uniqueIndex("users_tenant_email_uq").on(t.tenantId, t.email),
    uniqueIndex("users_tenant_bi_uq")
      .on(t.tenantId, t.biNumber)
      .where(sql`${t.biNumber} is not null`),
  ],
);

export const students = pgTable(
  "students",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    studentNumber: text("student_number").notNull(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    classGroupId: uuid("class_group_id").references(() => classGroups.id),
    currentYearOfStudy: smallint("current_year_of_study").notNull(),
    regime: studyRegime("regime").notNull().default("regular"),
    status: enrollmentStatus("status").notNull().default("matriculado"),
    admissionYear: smallint("admission_year").notNull(),
    registeredBy: uuid("registered_by").references(() => users.id),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    /** Exempt from the resit fees (recurso, época especial): why, who said so and when. Null = pays them. */
    resitFeeExemption: text("resit_fee_exemption"),
    resitFeeExemptBy: uuid("resit_fee_exempt_by").references(() => users.id),
    resitFeeExemptAt: timestamp("resit_fee_exempt_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("students_tenant_number_uq").on(t.tenantId, t.studentNumber),
    uniqueIndex("students_user_uq").on(t.userId),
    check(
      "students_resit_exemption_chk",
      sql`(${t.resitFeeExemption} is null) = (${t.resitFeeExemptBy} is null) and (${t.resitFeeExemption} is null) = (${t.resitFeeExemptAt} is null) and coalesce(char_length(${t.resitFeeExemption}) between 5 and 300, true)`,
    ),
  ],
);

export const lecturers = pgTable(
  "lecturers",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    staffNumber: text("staff_number").notNull(),
    departmentId: uuid("department_id").references(() => departments.id),
    academicTitle: text("academic_title"), // "Prof. Doutor", "Mestre"
  },
  (t) => [uniqueIndex("lecturers_user_uq").on(t.userId)],
);

/** Matrícula anual. */
export const enrollments = pgTable(
  "enrollments",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id),
    yearOfStudy: smallint("year_of_study").notNull(),
    status: enrollmentStatus("status").notNull().default("matriculado"),
    enrolledAt: createdAt(),
  },
  (t) => [
    uniqueIndex("enrollments_student_year_uq").on(
      t.studentId,
      t.academicYearId,
    ),
  ],
);

/* ─────────────────── Teaching & assessment ─────────────────── */

/** A disciplina taught to one turma in one semester by one docente. */
export const offerings = pgTable(
  "offerings",
  {
    id: id(),
    tenantId: tenantId(),
    disciplineId: uuid("discipline_id")
      .notNull()
      .references(() => disciplines.id),
    semesterId: uuid("semester_id")
      .notNull()
      .references(() => semesters.id),
    classGroupId: uuid("class_group_id")
      .notNull()
      .references(() => classGroups.id),
    lecturerId: uuid("lecturer_id").references(() => lecturers.id),
  },
  (t) => [
    index("offerings_tenant_idx").on(t.tenantId, t.semesterId),
    // A turma takes a disciplina once a semester, however often "Abrir disciplinas" is clicked.
    uniqueIndex("offerings_class_discipline_semester_uq").on(t.classGroupId, t.disciplineId, t.semesterId),
  ],
);

/** Inscrição do estudante numa disciplina. */
export const offeringEnrollments = pgTable(
  "offering_enrollments",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
  },
  (t) => [
    uniqueIndex("offering_enrollments_uq").on(t.offeringId, t.studentId),
  ],
);

/** Pauta: one assessment sheet per offering and epoch. */
export const gradeSheets = pgTable(
  "grade_sheets",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    epoch: assessmentEpoch("epoch").notNull().default("normal"),
    status: gradeSheetStatus("status").notNull().default("rascunho"),
    /** The regulation the sheet was validated under. */
    gradingSchemeId: uuid("grading_scheme_id").references(
      () => gradingSchemes.id,
    ),
    /**
     * The rules themselves, frozen at validation: a validated or published
     * pauta keeps them when the regulation is edited later. Cleared when the
     * pauta is returned to the docente.
     */
    rulesSnapshot: jsonb("rules_snapshot").$type<{ name: string; rules: GradingRules }>(),
    submittedBy: uuid("submitted_by").references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    validatedBy: uuid("validated_by").references(() => users.id),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    returnReason: text("return_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("grade_sheets_offering_epoch_uq").on(t.offeringId, t.epoch),
    index("grade_sheets_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

export const grades = pgTable(
  "grades",
  {
    id: id(),
    tenantId: tenantId(),
    gradeSheetId: uuid("grade_sheet_id")
      .notNull()
      .references(() => gradeSheets.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    continuous: grade("continuous"),
    exam: grade("exam"),
    examAbsent: boolean("exam_absent").notNull().default(false),
    /** Below the attendance minimum when the pauta was last computed: no exam, result "excluido". */
    excludedForAbsence: boolean("excluded_for_absence").notNull().default(false),
    final: grade("final"),
    result: gradeResult("result").notNull().default("pendente"),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("grades_sheet_student_uq").on(t.gradeSheetId, t.studentId),
    index("grades_tenant_student_idx").on(t.tenantId, t.studentId),
  ],
);

/** Immutable trail of every grade edit and every workflow transition. */
export const gradeAuditLog = pgTable(
  "grade_audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    gradeSheetId: uuid("grade_sheet_id")
      .notNull()
      .references(() => gradeSheets.id),
    gradeId: uuid("grade_id").references(() => grades.id),
    action: text("action")
      .$type<
        "lancamento" | "alteracao" | "submissao" | "validacao" | "publicacao" | "devolucao" | "transferencia" | "remocao" | "desistencia" | "readmissao"
      >()
      .notNull(),
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    reason: text("reason"),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("grade_audit_sheet_idx").on(t.tenantId, t.gradeSheetId)],
);

/**
 * Why each student sits the época especial (`src/lib/especial.ts`), recorded
 * by the Secretaria when admitting them to that pauta. Pautas opened before
 * reasons were recorded have none.
 */
export const especialAdmissions = pgTable(
  "especial_admissions",
  {
    id: id(),
    tenantId: tenantId(),
    gradeSheetId: uuid("grade_sheet_id")
      .notNull()
      .references(() => gradeSheets.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    reason: text("reason")
      .$type<"trabalhador_estudante" | "finalista" | "doenca" | "maternidade" | "estatuto" | "outro">()
      .notNull(),
    note: text("note"),
    grantedBy: uuid("granted_by")
      .notNull()
      .references(() => users.id),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    /** Taken off the pauta by the Secretaria before any exam grade, with why; the row stays as the record. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id),
    removalReason: text("removal_reason"),
  },
  (t) => [
    // One standing admission per student and pauta; a student taken off may be admitted again.
    uniqueIndex("especial_admissions_sheet_student_uq").on(t.gradeSheetId, t.studentId).where(sql`${t.removedAt} is null`),
    check(
      "especial_admissions_removal_chk",
      sql`(${t.removedAt} is null and ${t.removedBy} is null and ${t.removalReason} is null) or (${t.removedAt} is not null and ${t.removedBy} is not null and char_length(${t.removalReason}) between 5 and 300)`,
    ),
    index("especial_admissions_tenant_student_idx").on(t.tenantId, t.studentId),
    check("especial_admissions_reason_chk", sql`${t.reason} in ('trabalhador_estudante', 'finalista', 'doenca', 'maternidade', 'estatuto', 'outro')`),
    check(
      "especial_admissions_note_chk",
      sql`(${t.note} is null or char_length(${t.note}) between 1 and 300) and (${t.reason} not in ('estatuto', 'outro') or coalesce(char_length(${t.note}), 0) >= 5)`,
    ),
  ],
);

/**
 * The exam fee of each student on a recurso or época especial pauta: the
 * charge made when they were admitted (src/lib/recurso-fee.ts). A student who
 * withdraws (or is withdrawn by the Secretaria, with a reason) before the exam
 * leaves the pauta; the row stays, with who and when, as the record (the unpaid
 * charge is cancelled). Someone admitted again gets a new row, reusing a fee
 * already paid. Pautas opened without a fee have none.
 */
export const recursoFees = pgTable(
  "recurso_fees",
  {
    id: id(),
    tenantId: tenantId(),
    gradeSheetId: uuid("grade_sheet_id")
      .notNull()
      .references(() => gradeSheets.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnBy: uuid("withdrawn_by").references(() => users.id),
    /** Why, when the Secretaria withdrew the student (null when the student did it). */
    withdrawalReason: text("withdrawal_reason"),
    /** Waived by the Secretaria for this admission (the charge cancelled): when, by whom, why. */
    exemptedAt: timestamp("exempted_at", { withTimezone: true }),
    exemptedBy: uuid("exempted_by").references(() => users.id),
    exemptionReason: text("exemption_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("recurso_fees_sheet_student_uq").on(t.gradeSheetId, t.studentId).where(sql`${t.withdrawnAt} is null`),
    uniqueIndex("recurso_fees_invoice_uq").on(t.invoiceId).where(sql`${t.withdrawnAt} is null`),
    index("recurso_fees_tenant_student_idx").on(t.tenantId, t.studentId),
    check("recurso_fees_withdrawal_chk", sql`(${t.withdrawnAt} is null) = (${t.withdrawnBy} is null)`),
    check(
      "recurso_fees_reason_chk",
      sql`${t.withdrawalReason} is null or (${t.withdrawnAt} is not null and char_length(${t.withdrawalReason}) between 5 and 300)`,
    ),
    check(
      "recurso_fees_exemption_chk",
      sql`(${t.exemptedAt} is null) = (${t.exemptedBy} is null) and (${t.exemptedAt} is null) = (${t.exemptionReason} is null) and coalesce(char_length(${t.exemptionReason}) between 5 and 300, true)`,
    ),
  ],
);

export const examSessions = pgTable(
  "exam_sessions",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    /** Prova de frequência (during the semester) or exame (in an exam epoch). */
    kind: text("kind").$type<"frequencia" | "exame">().notNull().default("exame"),
    epoch: assessmentEpoch("epoch").notNull().default("normal"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: smallint("duration_minutes").notNull().default(120),
    roomId: uuid("room_id").references(() => rooms.id),
  },
  (t) => [index("exam_sessions_tenant_idx").on(t.tenantId, t.startsAt)],
);

export const scheduleEntries = pgTable(
  "schedule_entries",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    weekday: smallint("weekday").notNull(), // 1 = segunda … 6 = sábado
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    roomId: uuid("room_id").references(() => rooms.id),
    kind: text("kind").$type<"teorica" | "pratica">().notNull(),
  },
  (t) => [index("schedule_tenant_idx").on(t.tenantId, t.offeringId)],
);

/**
 * A room (sala, laboratório, anfiteatro) that lessons and exams are held in.
 * Names are unique without regard to case. A room with no capacity yet (one
 * carried over from the old free-text rooms) is not checked against turma
 * sizes until the Secretaria sets it. Retired rooms stay for the history but
 * can't be booked.
 */
export const rooms = pgTable(
  "rooms",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    capacity: smallint("capacity"),
    kind: text("kind").$type<"sala" | "laboratorio" | "anfiteatro" | "outro">().notNull().default("sala"),
    building: text("building"),
    /** The faculty that looks after the room; null for rooms shared by the whole university. */
    facultyId: uuid("faculty_id").references(() => faculties.id),
    /** What the room has, from ROOM_EQUIPMENT_LABEL in src/lib/timetable.ts (projector, computers, wheelchair access…). */
    equipment: text("equipment").array().$type<string[]>().notNull().default(sql`'{}'::text[]`),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("rooms_name_uq").on(t.tenantId, sql`lower(${t.name})`), check("rooms_capacity_ck", sql`${t.capacity} is null or ${t.capacity} > 0`)],
);

/**
 * When a docente can't teach: every week (e.g. Tuesday mornings), in every
 * semester or one, or on one date only. A weekly period blocks lessons; any
 * period blocks tests and invigilation then. Kept by the docente or the Secretaria.
 */
export const lecturerUnavailability = pgTable(
  "lecturer_unavailability",
  {
    id: id(),
    tenantId: tenantId(),
    lecturerId: uuid("lecturer_id")
      .notNull()
      .references(() => lecturers.id, { onDelete: "cascade" }),
    weekday: smallint("weekday").notNull(), // 1 = segunda … 6 = sábado
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    /** Only in this semester; null for every semester. */
    semesterId: uuid("semester_id").references(() => semesters.id, { onDelete: "cascade" }),
    /** Only on this date (weekday is then that date's); null for every week. */
    onDate: date("on_date"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("lecturer_unavailability_idx").on(t.tenantId, t.lecturerId, t.weekday)],
);

/**
 * Days without lessons (feriados, pausas lectivas, a day the university
 * closes), for the whole university or one faculty. Weekly lessons that fall
 * on them don't happen: they aren't counted as lessons to come, nor asked for
 * a roll call. From `startsOn` to `endsOn`, both included.
 */
export const teachingBreaks = pgTable(
  "teaching_breaks",
  {
    id: id(),
    tenantId: tenantId(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    label: text("label").notNull(),
    kind: text("kind").$type<"feriado" | "pausa" | "outro">().notNull().default("feriado"),
    /** Only this faculty's lessons; null for the whole university. */
    facultyId: uuid("faculty_id").references(() => faculties.id),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("teaching_breaks_tenant_idx").on(t.tenantId, t.startsOn), check("teaching_breaks_dates_ck", sql`${t.endsOn} >= ${t.startsOn}`)],
);

/**
 * One weekly lesson that won't happen (or didn't) on one date: cancelled by
 * its docente or the Secretaria, with the reason the students are given.
 */
export const lessonCancellations = pgTable(
  "lesson_cancellations",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    scheduleEntryId: uuid("schedule_entry_id")
      .notNull()
      .references(() => scheduleEntries.id, { onDelete: "cascade" }),
    onDate: date("on_date").notNull(),
    reason: text("reason").notNull(),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("lesson_cancellations_slot_uq").on(t.scheduleEntryId, t.onDate),
    index("lesson_cancellations_tenant_idx").on(t.tenantId, t.offeringId, t.onDate),
  ],
);

/** Staff who watch over (vigiam) a test or exam: docentes or Secretaria staff. */
export const examInvigilators = pgTable(
  "exam_invigilators",
  {
    id: id(),
    tenantId: tenantId(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => examSessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedBy: uuid("assigned_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("exam_invigilators_user_uq").on(t.examId, t.userId),
    index("exam_invigilators_user_idx").on(t.tenantId, t.userId),
  ],
);

/**
 * One lesson (aula) of an offering, with its roll call. A lesson is identified
 * by its offering, date and start time, so the same lesson can't be entered
 * twice. Drafts are invisible to students and to the counts.
 */
export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    /** The timetable slot this lesson was given in, when it was one. */
    scheduleEntryId: uuid("schedule_entry_id").references(() => scheduleEntries.id),
    sessionDate: date("session_date").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at"),
    kind: text("kind").$type<"teorica" | "pratica">().notNull().default("teorica"),
    /** Sumário: what the lesson covered. */
    topic: text("topic"),
    status: attendanceSessionStatus("status").notNull().default("rascunho"),
    /** Bumped on every save, so two people editing at once can't overwrite each other. */
    version: integer("version").notNull().default(1),
    /** Null only for lessons recorded before this module (imported or demo). */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    submittedBy: uuid("submitted_by").references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("attendance_sessions_lesson_uq").on(t.offeringId, t.sessionDate, t.startsAt),
    // A timetable slot is given once a day, whatever time the docente types.
    uniqueIndex("attendance_sessions_slot_uq").on(t.scheduleEntryId, t.sessionDate),
    index("attendance_sessions_tenant_idx").on(t.tenantId, t.offeringId, t.sessionDate),
    check(
      "attendance_sessions_submitted_chk",
      sql`(${t.status} = 'submetida') = (${t.submittedAt} is not null)`,
    ),
  ],
);

export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: id(),
    tenantId: tenantId(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => attendanceSessions.id),
    /** Copied from the session, for the per-discipline counts. */
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    /** Copied from the session. */
    sessionDate: date("session_date").notNull(),
    status: attendanceStatus("status").notNull(),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_records_session_student_uq").on(t.sessionId, t.studentId),
    index("attendance_tenant_student_idx").on(t.tenantId, t.studentId),
    index("attendance_offering_idx").on(t.tenantId, t.offeringId),
  ],
);

/** Immutable trail of attendance: lessons created and submitted, and every change after submission. */
export const attendanceAuditLog = pgTable(
  "attendance_audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => attendanceSessions.id),
    studentId: uuid("student_id").references(() => students.id),
    action: text("action")
      .$type<"criacao" | "submissao" | "alteracao" | "justificacao" | "dados_aula">()
      .notNull(),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    reason: text("reason"),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("attendance_audit_session_idx").on(t.tenantId, t.sessionId),
    index("attendance_audit_student_idx").on(t.tenantId, t.studentId),
  ],
);

/** Pedido de justificação de falta: one absence, the student's reason, and the review. */
export const absenceJustifications = pgTable(
  "absence_justifications",
  {
    id: id(),
    tenantId: tenantId(),
    recordId: uuid("record_id")
      .notNull()
      .references(() => attendanceRecords.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    reason: text("reason").notNull(),
    status: justificationStatus("status").notNull().default("pendente"),
    requestedAt: createdAt(),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
  },
  (t) => [
    // One open request per absence; a refused one can be followed by a new request.
    uniqueIndex("absence_justifications_pending_uq").on(t.recordId).where(sql`${t.status} = 'pendente'`),
    index("absence_justifications_tenant_idx").on(t.tenantId, t.status),
    check(
      "absence_justifications_review_chk",
      sql`(${t.status} = 'pendente') = (${t.reviewedAt} is null)`,
    ),
  ],
);

/**
 * A document the student attached to a justification request (atestado,
 * declaração), kept in the database with the request. Seen only by the
 * student and the staff who decide justifications; fixed once decided.
 */
export const justificationFiles = pgTable(
  "justification_files",
  {
    id: id(),
    tenantId: tenantId(),
    justificationId: uuid("justification_id")
      .notNull()
      .references(() => absenceJustifications.id),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").$type<"application/pdf" | "image/jpeg" | "image/png">().notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    content: bytes("content").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("justification_files_request_idx").on(t.tenantId, t.justificationId),
    check("justification_files_type_chk", sql`${t.mimeType} in ('application/pdf', 'image/jpeg', 'image/png')`),
    check("justification_files_size_chk", sql`${t.sizeBytes} between 1 and 4194304 and octet_length(${t.content}) = ${t.sizeBytes}`),
  ],
);

/** Attendance warnings already sent: each level once per student and discipline. */
export const attendanceAlerts = pgTable(
  "attendance_alerts",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    level: text("level").$type<"aviso" | "limite">().notNull(),
    sentAt: createdAt(),
  },
  (t) => [uniqueIndex("attendance_alerts_uq").on(t.studentId, t.offeringId, t.level)],
);

/**
 * A student admitted to a disciplina's época normal exam despite falling below
 * the attendance minimum, by decision of the Secretaria (illness with a medical
 * note, a decision of the director). At most one in force per student and
 * disciplina; a revoked one is kept with who revoked it and why.
 */
export const examAdmissions = pgTable(
  "exam_admissions",
  {
    id: id(),
    tenantId: tenantId(),
    offeringId: uuid("offering_id")
      .notNull()
      .references(() => offerings.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    reason: text("reason").notNull(),
    grantedBy: uuid("granted_by")
      .notNull()
      .references(() => users.id),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revocationReason: text("revocation_reason"),
  },
  (t) => [
    uniqueIndex("exam_admissions_active_uq").on(t.offeringId, t.studentId).where(sql`${t.revokedAt} is null`),
    index("exam_admissions_tenant_idx").on(t.tenantId, t.offeringId),
  ],
);

/* ─────────────────────────── Finance ─────────────────────────── */

/** All money is stored in cêntimos de Kwanza (1 Kz = 100 cêntimos). */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    academicYearId: uuid("academic_year_id").references(() => academicYears.id),
    kind: invoiceKind("kind").notNull(),
    description: text("description").notNull(),
    reference: text("reference").notNull(), // referência de pagamento
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    dueDate: date("due_date").notNull(),
    status: invoiceStatus("status").notNull().default("pendente"),
    /** For a late fee (kind "multa"): the propina it penalises. One fee per propina. */
    penaltyForId: uuid("penalty_for_id").references((): AnyPgColumn => invoices.id),
    /** When the student was reminded that this payment is due. */
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** Set together with status "anulada": a cancelled charge keeps who cancelled it and why. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancellationReason: text("cancellation_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("invoices_tenant_student_idx").on(t.tenantId, t.studentId),
    uniqueIndex("invoices_penalty_for_uq").on(t.penaltyForId),
    /** A payment reference identifies one charge. */
    uniqueIndex("invoices_tenant_reference_uq").on(t.tenantId, t.reference),
    check("invoices_cancellation_complete", sql`(${t.status} = 'anulada') = (${t.cancelledAt} is not null)`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    method: paymentMethod("method").notNull(),
    transactionRef: text("transaction_ref"),
    receiptNumber: text("receipt_number").notNull(),
    /** Printed on the receipt so anyone can check it is genuine: 16 hex characters, random. */
    verificationCode: text("verification_code")
      .notNull()
      .default(sql`upper(substr(md5(gen_random_uuid()::text), 1, 16))`),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    status: paymentStatus("status").notNull().default("valida"),
    /** Who entered the payment; null for payments from before the Tesouraria screens (imported or demo). */
    recordedBy: uuid("recorded_by").references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by").references(() => users.id),
    reversalReason: text("reversal_reason"),
    /** Random key sent with the payment form: submitting it twice records one payment. */
    requestKey: text("request_key"),
  },
  (t) => [
    index("payments_tenant_student_idx").on(t.tenantId, t.studentId),
    index("payments_invoice_idx").on(t.invoiceId),
    uniqueIndex("payments_tenant_receipt_uq").on(t.tenantId, t.receiptNumber),
    uniqueIndex("payments_verification_uq").on(t.verificationCode),
    uniqueIndex("payments_request_key_uq").on(t.tenantId, t.requestKey),
    /** The same bank transfer or Multicaixa transaction can't be entered twice (a reversed one can be re-entered). */
    uniqueIndex("payments_transaction_uq")
      .on(t.tenantId, t.method, t.transactionRef)
      .where(sql`${t.status} = 'valida' and ${t.transactionRef} is not null`),
    check("payments_amount_positive", sql`${t.amountCents} > 0`),
    check(
      "payments_reversal_complete",
      sql`(${t.status} = 'anulada') = (${t.reversedAt} is not null and ${t.reversalReason} is not null)`,
    ),
  ],
);

/**
 * Receipt numbers, per university and calendar year (RC-2026/00001). Taken
 * inside the payment's transaction, so a failed payment leaves no gap.
 */
export const receiptCounters = pgTable(
  "receipt_counters",
  {
    tenantId: tenantId(),
    year: integer("year").notNull(),
    lastValue: integer("last_value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.year] })],
);

/* ─────────────────── Notifications & documents ─────────────────── */

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind")
      .$type<"notas" | "financeiro" | "academico" | "documentos" | "presencas">()
      .notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    href: text("href"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.tenantId, t.userId)],
);

/**
 * The kinds of document students may ask the Secretaria for, set by the
 * administrator: the name, what it is for, the indicative time, the
 * emolumento and what it says when printed (`model`, see DOCUMENT_MODELS in
 * src/lib/documents.ts; "texto" prints `body`). A kind that has been asked
 * for is retired (`requestable` false) rather than deleted, and keeps its model.
 */
export const documentTypes = pgTable(
  "document_types",
  {
    id: id(),
    tenantId: tenantId(),
    /** What requests carry in `academic_documents.kind`; made from the first label, never changed. */
    code: text("code").notNull(),
    label: text("label").notNull(),
    hint: text("hint").notNull(),
    /** Indicative time, in working days. */
    days: smallint("days").notNull(),
    /** Emolumento in cêntimos, charged when a student asks; 0 = free. */
    feeCents: integer("fee_cents").notNull().default(0),
    model: text("model").$type<DocumentModel>().notNull(),
    body: text("body"),
    requestable: boolean("requestable").notNull().default(true),
    position: smallint("position").notNull().default(0),
    createdAt: createdAt(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("document_types_code_uq").on(t.tenantId, t.code),
    uniqueIndex("document_types_label_uq").on(t.tenantId, sql`lower(${t.label})`),
    check("document_types_days_ck", sql`${t.days} between 1 and 60`),
    check("document_types_fee_ck", sql`${t.feeCents} >= 0`),
    check("document_types_body_ck", sql`(${t.model} = 'texto') = (${t.body} is not null)`),
  ],
);

export const academicDocuments = pgTable(
  "academic_documents",
  {
    id: id(),
    tenantId: tenantId(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    /** The kind's code in `document_types`. */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    /** What the student needs it for ("para efeitos de bolsa de estudo"); printed on declarations. */
    purpose: text("purpose"),
    status: documentStatus("status").notNull().default("solicitado"),
    requestedAt: createdAt(),
    /** Who took the request in hand, and when. */
    processedBy: uuid("processed_by").references(() => users.id),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    issuedBy: uuid("issued_by").references(() => users.id),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    collectedBy: uuid("collected_by").references(() => users.id),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    rejectedBy: uuid("rejected_by").references(() => users.id),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    /** An issued document withdrawn by the Secretaria (wrong data, issued by mistake): its code then checks as annulled. */
    annulledBy: uuid("annulled_by").references(() => users.id),
    annulledAt: timestamp("annulled_at", { withTimezone: true }),
    annulmentReason: text("annulment_reason"),
    /** Printed on the issued document so anyone can check it is genuine: 16 hex characters, random. */
    verificationCode: text("verification_code"),
    /** What the document says, frozen when it is issued: later changes to the record don't rewrite it. */
    content: jsonb("content").$type<DocumentContent>(),
    /** The emolumento charged for it (kind "emolumento"); null when the kind was free or the request predates fees. */
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    /** Set on annulment when the student may ask for the same kind again without paying (the Secretaria's mistake). */
    freeReplacement: boolean("free_replacement").notNull().default(false),
    /** The annulled document this request replaces free of charge. */
    replacesId: uuid("replaces_id").references((): AnyPgColumn => academicDocuments.id),
  },
  (t) => [
    index("documents_tenant_student_idx").on(t.tenantId, t.studentId),
    uniqueIndex("documents_verification_uq").on(t.verificationCode),
    uniqueIndex("documents_invoice_uq").on(t.invoiceId),
    // An annulled document is replaced free of charge once.
    uniqueIndex("documents_replaces_uq").on(t.replacesId),
    // One open request per document kind: asking twice doesn't make it come faster.
    uniqueIndex("documents_open_request_uq")
      .on(t.studentId, t.kind)
      .where(sql`${t.status} in ('solicitado', 'em_processamento')`),
    foreignKey({ name: "documents_kind_fk", columns: [t.tenantId, t.kind], foreignColumns: [documentTypes.tenantId, documentTypes.code] }),
  ],
);

/**
 * Propinas e emolumentos for one course in one academic year. Registration
 * generates the student's invoices from this plan.
 */
export const feePlans = pgTable(
  "fee_plans",
  {
    id: id(),
    tenantId: tenantId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id),
    enrollmentFeeCents: bigint("enrollment_fee_cents", { mode: "number" }).notNull(),
    monthlyFeeCents: bigint("monthly_fee_cents", { mode: "number" }).notNull(),
    /** First month with a propina, "YYYY-MM". */
    firstMonth: text("first_month").notNull(),
    instalments: smallint("instalments").notNull().default(10),
    /** Day of the month each propina is due. */
    dueDay: smallint("due_day").notNull().default(10),
    /** This course's taxa de recurso and época especial fee for the year, in cêntimos; null = the university's (Definições). */
    recursoFeeCents: bigint("recurso_fee_cents", { mode: "number" }),
    especialFeeCents: bigint("especial_fee_cents", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("fee_plans_course_year_uq").on(t.tenantId, t.courseId, t.academicYearId),
    check(
      "fee_plans_resit_fees_chk",
      sql`coalesce(${t.recursoFeeCents}, 0) between 0 and 100000000 and coalesce(${t.especialFeeCents}, 0) between 0 and 100000000`,
    ),
  ],
);

/** One-time codes a new user exchanges for a password. Only a hash is stored. */
export const accountActivations = pgTable(
  "account_activations",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    failedAttempts: smallint("failed_attempts").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("account_activations_user_idx").on(t.tenantId, t.userId)],
);

/** Per-tenant sequences, e.g. student numbers per admission year. */
export const counters = pgTable(
  "counters",
  {
    tenantId: tenantId(),
    name: text("name").notNull(),
    value: integer("value").notNull().default(0),
  },
  (t) => [uniqueIndex("counters_pk").on(t.tenantId, t.name)],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // random token hash
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tenantId: tenantId(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** Last request seen with this session (updated at most every few minutes), for the idle timeout. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

/**
 * Failed sign-in and activation attempts, for throttling. Keys are hashes of
 * the email or the IP address, never the values themselves. Rows older than a
 * day are deleted as new ones arrive.
 */
export const authAttempts = pgTable(
  "auth_attempts",
  {
    id: id(),
    keyHash: text("key_hash").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("auth_attempts_key_time_idx").on(t.keyHash, t.createdAt), index("auth_attempts_time_idx").on(t.createdAt)],
);

/**
 * Activity log for everything outside grade entry (which has its own
 * grade_audit_log): sign-ins, registrations, user and permission changes,
 * settings and academic structure. Append-only.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    /** Null for events without a signed-in user, e.g. a failed sign-in. */
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(), // e.g. "utilizador.criado"
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_tenant_time_idx").on(t.tenantId, t.createdAt),
    index("audit_log_entity_idx").on(t.tenantId, t.entityType, t.entityId),
  ],
);
