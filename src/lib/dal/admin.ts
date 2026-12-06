import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { InstitutionSettings } from "@/db/schema";
import type { Viewer } from "@/lib/auth";
import { type AttendancePolicy, validateAttendancePolicy } from "@/lib/attendance";
import { AUDIT_GROUPS, recordAudit, type AuditGroup } from "@/lib/audit";
import { bankAccounts, parseBankAccounts, sameAccounts, type BankAccountInput } from "@/lib/bank";
import { parseRecursoFee } from "@/lib/recurso-fee";
import { fullPaymentKinds, INVOICE_KINDS, type InvoiceKind } from "@/lib/finance";
import { MAX_OWED_CREDITS_LIMIT, MAX_OWED_LIMIT, PROGRESSION_BY, progressionRule, type ProgressionBy } from "@/lib/progression";
import { fold, isValidBI, normalizePhone, PROVINCES } from "@/lib/locale";
import {
  can,
  cleanGrants,
  PERMISSIONS,
  ROLE_LABEL,
  SCOPABLE_ROLES,
  STAFF_ROLES,
  type Permission,
  type Role,
  type StaffRole,
} from "@/lib/permissions";
import { createActivation } from "./registration";
import { scopeName } from "./scope";

/**
 * Administration: staff accounts, roles and permissions, account status,
 * university settings and the activity log. Every query is scoped to the
 * viewer's tenant and every change is written to the activity log.
 */

const s = schema;

export class AdminError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

function assertCan(viewer: Viewer, permission: Permission) {
  if (!can(viewer, permission)) throw new AdminError("Sem permissão para esta operação.");
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/* ───────────── Overview ───────────── */

export async function getAdminOverview(viewer: Viewer) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const t = viewer.tenantId;
  const [byRole, pending, suspended, [year], [semester]] = await Promise.all([
    db.select({ role: s.users.role, n: count() }).from(s.users).where(eq(s.users.tenantId, t)).groupBy(s.users.role),
    db.select({ n: count() }).from(s.users).where(and(eq(s.users.tenantId, t), isNull(s.users.passwordHash))),
    db.select({ n: count() }).from(s.users).where(and(eq(s.users.tenantId, t), eq(s.users.status, "suspenso"))),
    db.select().from(s.academicYears).where(and(eq(s.academicYears.tenantId, t), eq(s.academicYears.isCurrent, true))),
    db.select().from(s.semesters).where(and(eq(s.semesters.tenantId, t), eq(s.semesters.isCurrent, true))),
  ]);
  const roles = Object.fromEntries(byRole.map((r) => [r.role, r.n])) as Partial<Record<Role, number>>;
  return {
    roles,
    staff: STAFF_ROLES.reduce((sum, r) => sum + (roles[r] ?? 0), 0),
    students: roles.student ?? 0,
    pending: pending[0].n,
    suspended: suspended[0].n,
    year: year ?? null,
    semester: semester ?? null,
  };
}

/* ───────────── Users ───────────── */

export type UserFilter = "funcionarios" | "estudantes" | "por_activar" | "suspensos";

/** Accounts per page in the administration list. */
export const USERS_PER_PAGE = 50;

export async function listUsers(viewer: Viewer, filter: UserFilter = "funcionarios", q = "", role?: Role, page = 1) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const term = q.trim();
  const where = and(
    eq(s.users.tenantId, viewer.tenantId),
    filter === "funcionarios" ? inArray(s.users.role, [...STAFF_ROLES]) : undefined,
    filter === "estudantes" ? eq(s.users.role, "student") : undefined,
    filter === "por_activar" ? isNull(s.users.passwordHash) : undefined,
    filter === "suspensos" ? eq(s.users.status, "suspenso") : undefined,
    role ? eq(s.users.role, role) : undefined,
    term
      ? or(
          ilike(s.users.fullName, `%${term}%`),
          ilike(s.users.email, `%${term}%`),
          ilike(s.users.biNumber, `${term}%`),
          ilike(s.students.studentNumber, `${term}%`),
        )
      : undefined,
  );
  const current = Math.max(1, Math.floor(page));
  const [rows, [{ total }]] = await Promise.all([
    db
    .select({
      id: s.users.id,
      fullName: s.users.fullName,
      email: s.users.email,
      role: s.users.role,
      status: s.users.status,
      grants: s.users.grants,
      activated: sql<boolean>`${s.users.passwordHash} is not null`,
      studentNumber: s.students.studentNumber,
      staffNumber: s.lecturers.staffNumber,
      createdAt: s.users.createdAt,
    })
    .from(s.users)
    .leftJoin(s.students, eq(s.students.userId, s.users.id))
    .leftJoin(s.lecturers, eq(s.lecturers.userId, s.users.id))
    .where(where)
    .orderBy(asc(s.users.fullName), asc(s.users.id))
    .limit(USERS_PER_PAGE)
    .offset((current - 1) * USERS_PER_PAGE),
    db.select({ total: count() }).from(s.users).leftJoin(s.students, eq(s.students.userId, s.users.id)).where(where),
  ]);
  return { rows, total, page: current, perPage: USERS_PER_PAGE };
}

export async function getUserDetail(viewer: Viewer, userId: string) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const [row] = await db
    .select({
      user: s.users,
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      yearOfStudy: s.students.currentYearOfStudy,
      classCode: s.classGroups.code,
      course: s.courses.name,
      lecturer: s.lecturers,
      department: s.departments.name,
    })
    .from(s.users)
    .leftJoin(s.students, eq(s.students.userId, s.users.id))
    .leftJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .leftJoin(s.lecturers, eq(s.lecturers.userId, s.users.id))
    .leftJoin(s.departments, eq(s.departments.id, s.lecturers.departmentId))
    .where(and(eq(s.users.id, userId), eq(s.users.tenantId, viewer.tenantId)));
  if (!row) return null;

  const [[lastSignIn], [activation], activity, [{ sessions }]] = await Promise.all([
    db
      .select({ at: s.auditLog.createdAt })
      .from(s.auditLog)
      .where(and(eq(s.auditLog.tenantId, viewer.tenantId), eq(s.auditLog.actorUserId, userId), eq(s.auditLog.action, "auth.entrada")))
      .orderBy(desc(s.auditLog.createdAt))
      .limit(1),
    db
      .select()
      .from(s.accountActivations)
      .where(and(eq(s.accountActivations.tenantId, viewer.tenantId), eq(s.accountActivations.userId, userId)))
      .orderBy(desc(s.accountActivations.createdAt))
      .limit(1),
    db
      .select({ id: s.auditLog.id, at: s.auditLog.createdAt, summary: s.auditLog.summary, action: s.auditLog.action, actor: s.users.fullName })
      .from(s.auditLog)
      .leftJoin(s.users, eq(s.users.id, s.auditLog.actorUserId))
      .where(
        and(
          eq(s.auditLog.tenantId, viewer.tenantId),
          or(eq(s.auditLog.actorUserId, userId), and(eq(s.auditLog.entityType, "utilizador"), eq(s.auditLog.entityId, userId))),
        ),
      )
      .orderBy(desc(s.auditLog.createdAt))
      .limit(12),
    db
      .select({ sessions: count() })
      .from(s.sessions)
      .where(and(eq(s.sessions.userId, userId), sql`${s.sessions.expiresAt} > now()`)),
  ]);

  const { passwordHash, ...user } = row.user;
  return {
    user,
    activated: passwordHash !== null,
    student: row.studentId
      ? { id: row.studentId, number: row.studentNumber!, course: row.course!, yearOfStudy: row.yearOfStudy!, classCode: row.classCode }
      : null,
    lecturer: row.lecturer ? { ...row.lecturer, department: row.department } : null,
    lastSignIn: lastSignIn?.at ?? null,
    activation: activation ?? null,
    activity,
    openSessions: sessions,
  };
}

export async function listDepartments(viewer: Viewer) {
  const db = await getDb();
  return db
    .select({ id: s.departments.id, name: s.departments.name, faculty: s.faculties.name })
    .from(s.departments)
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .where(eq(s.departments.tenantId, viewer.tenantId))
    .orderBy(asc(s.faculties.name), asc(s.departments.name));
}

async function emailDomain(db: DB | Tx, tenantId: string) {
  const [inst] = await db.select().from(s.institutions).where(eq(s.institutions.id, tenantId));
  return { inst, domain: inst.emailDomain ?? inst.email?.split("@")[1] ?? `${inst.slug}.ao` };
}

/** Domain of institutional emails, e.g. "unipalanca.ao". */
export async function getEmailDomain(viewer: Viewer) {
  return (await emailDomain(await getDb(), viewer.tenantId)).domain;
}

async function nextStaffNumber(tx: Tx, tenantId: string) {
  await tx
    .insert(s.counters)
    .values({ tenantId, name: "staff_number", value: 0 })
    .onConflictDoNothing({ target: [s.counters.tenantId, s.counters.name] });
  for (;;) {
    const [{ value }] = await tx
      .update(s.counters)
      .set({ value: sql`${s.counters.value} + 1` })
      .where(and(eq(s.counters.tenantId, tenantId), eq(s.counters.name, "staff_number")))
      .returning({ value: s.counters.value });
    const candidate = `D${String(value).padStart(4, "0")}`;
    const [taken] = await tx
      .select({ id: s.lecturers.id })
      .from(s.lecturers)
      .where(and(eq(s.lecturers.tenantId, tenantId), eq(s.lecturers.staffNumber, candidate)));
    if (!taken) return candidate;
  }
}

export type StaffInput = {
  fullName: string;
  emailLocal: string;
  role: string;
  phone: string;
  biNumber: string;
  departmentId?: string;
  academicTitle?: string;
  staffNumber?: string;
  grants?: string[];
  /** "", "faculdade:<id>" or "curso:<id>"; ignored for administrators. */
  scope?: string;
};

export type CreatedStaff = {
  userId: string;
  fullName: string;
  email: string;
  role: StaffRole;
  staffNumber: string | null;
  activationCode: string;
  activationExpiresAt: Date;
};

/** Create a staff account without a password; the person activates it with the code. */
export async function createStaffUser(viewer: Viewer, input: StaffInput): Promise<CreatedStaff> {
  assertCan(viewer, "admin.utilizadores");
  const errors: Record<string, string> = {};
  const fullName = input.fullName.trim().replace(/\s+/g, " ");
  if (fullName.split(" ").length < 2) errors.fullName = "Indique o nome completo.";
  const local = fold(input.emailLocal).replace(/@.*$/, "");
  if (!/^[a-z0-9]+([._-][a-z0-9]+)*$/.test(local)) errors.emailLocal = "Use letras, números e pontos (ex.: ana.silva).";
  const role = input.role as StaffRole;
  if (!STAFF_ROLES.includes(role)) errors.role = "Escolha o papel.";
  const bi = input.biNumber.trim().toUpperCase().replace(/\s/g, "");
  if (!isValidBI(bi)) errors.biNumber = "BI inválido (9 dígitos, 2 letras, 3 dígitos).";
  const phone = input.phone.trim() ? normalizePhone(input.phone) : null;
  if (input.phone.trim() && !phone) errors.phone = "Telefone angolano inválido.";
  const staffNumber = input.staffNumber?.trim().toUpperCase() || null;
  if (staffNumber && !/^[A-Z0-9-]{2,12}$/.test(staffNumber)) errors.staffNumber = "N.º de funcionário inválido.";

  const db = await getDb();
  const { domain } = await emailDomain(db, viewer.tenantId);
  const email = `${local}@${domain}`;
  if (!errors.emailLocal) {
    const [taken] = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, viewer.tenantId), eq(s.users.email, email)));
    if (taken) errors.emailLocal = "Este email já está em uso.";
  }
  if (!errors.biNumber) {
    const [taken] = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, viewer.tenantId), eq(s.users.biNumber, bi)));
    if (taken) errors.biNumber = "Já existe um utilizador com este BI.";
  }
  if (role === "lecturer" && input.departmentId) {
    const [dep] = await db
      .select({ id: s.departments.id })
      .from(s.departments)
      .where(and(eq(s.departments.id, input.departmentId), eq(s.departments.tenantId, viewer.tenantId)));
    if (!dep) errors.departmentId = "Departamento desconhecido.";
  }
  if (role === "lecturer" && staffNumber) {
    const [taken] = await db
      .select({ id: s.lecturers.id })
      .from(s.lecturers)
      .where(and(eq(s.lecturers.tenantId, viewer.tenantId), eq(s.lecturers.staffNumber, staffNumber)));
    if (taken) errors.staffNumber = "Este n.º de funcionário já existe.";
  }
  if (Object.keys(errors).length) throw new AdminError("Corrija os campos assinalados.", errors);

  const grants = cleanGrants(role, input.grants ?? []);
  const scope = SCOPABLE_ROLES.includes(role) ? await resolveScope(db, viewer.tenantId, input.scope ?? "") : {};
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(s.users)
      .values({ tenantId: viewer.tenantId, email, fullName, role, phone, biNumber: bi, nif: bi, passwordHash: null, grants, ...scope })
      .returning();
    let number: string | null = null;
    if (role === "lecturer") {
      number = staffNumber ?? (await nextStaffNumber(tx, viewer.tenantId));
      await tx.insert(s.lecturers).values({
        tenantId: viewer.tenantId,
        userId: user.id,
        staffNumber: number,
        departmentId: input.departmentId || null,
        academicTitle: input.academicTitle?.trim() || null,
      });
    }
    const activation = await createActivation(tx, viewer.tenantId, user.id, viewer.userId);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "utilizador.criado",
        entityType: "utilizador",
        entityId: user.id,
        summary: `Criou a conta de ${fullName} (${ROLE_LABEL[role]})`,
        metadata: { role, grants },
      },
      tx,
    );
    return {
      userId: user.id,
      fullName,
      email,
      role,
      staffNumber: number,
      activationCode: activation.code,
      activationExpiresAt: activation.expiresAt,
    };
  });
}

async function loadTarget(db: DB, viewer: Viewer, userId: string) {
  const [u] = await db
    .select()
    .from(s.users)
    .where(and(eq(s.users.id, userId), eq(s.users.tenantId, viewer.tenantId)));
  if (!u) throw new AdminError("Utilizador não encontrado.");
  return u;
}

/** Refuse changes that would leave the university without an active administrator. */
async function assertAnotherAdmin(db: DB, tenantId: string, exceptUserId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(s.users)
    .where(
      and(
        eq(s.users.tenantId, tenantId),
        eq(s.users.role, "institution_admin"),
        eq(s.users.status, "activo"),
        ne(s.users.id, exceptUserId),
      ),
    );
  if (n === 0) throw new AdminError("A universidade tem de manter pelo menos um administrador activo.");
}

export async function changeRole(viewer: Viewer, userId: string, newRole: string) {
  assertCan(viewer, "admin.utilizadores");
  const role = newRole as StaffRole;
  if (!STAFF_ROLES.includes(role)) throw new AdminError("Papel inválido.");
  const db = await getDb();
  const u = await loadTarget(db, viewer, userId);
  if (u.role === "student") throw new AdminError("O papel de um estudante não pode ser alterado aqui.");
  if (u.role === role) return;
  if (u.id === viewer.userId) throw new AdminError("Não pode alterar o seu próprio papel. Peça a outro administrador.");
  if (u.role === "institution_admin") await assertAnotherAdmin(db, viewer.tenantId, u.id);

  await db.transaction(async (tx) => {
    // Extra grants that the new role already includes are dropped.
    // An administrator works for the whole university: no âmbito.
    const keepScope = SCOPABLE_ROLES.includes(role);
    await tx
      .update(s.users)
      .set({
        role,
        grants: cleanGrants(role, u.grants),
        ...(keepScope ? {} : { scopeFacultyId: null, scopeCourseId: null }),
      })
      .where(eq(s.users.id, u.id));
    if (role === "lecturer") {
      const [existing] = await tx.select({ id: s.lecturers.id }).from(s.lecturers).where(eq(s.lecturers.userId, u.id));
      if (!existing) {
        await tx.insert(s.lecturers).values({ tenantId: viewer.tenantId, userId: u.id, staffNumber: await nextStaffNumber(tx, viewer.tenantId) });
      }
    }
    // Sessions carry no role, but ending them makes the change take effect everywhere at once.
    await tx.delete(s.sessions).where(eq(s.sessions.userId, u.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "utilizador.papel",
        entityType: "utilizador",
        entityId: u.id,
        summary: `Mudou o papel de ${u.fullName}: ${ROLE_LABEL[u.role]} → ${ROLE_LABEL[role]}`,
        metadata: { from: u.role, to: role },
      },
      tx,
    );
  });
}

export async function setGrants(viewer: Viewer, userId: string, requested: string[]) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const u = await loadTarget(db, viewer, userId);
  if (u.role === "student") throw new AdminError("Estudantes não recebem permissões adicionais.");
  if (u.id === viewer.userId) throw new AdminError("Não pode alterar as suas próprias permissões.");
  const grants = cleanGrants(u.role, requested);
  const added = grants.filter((g) => !u.grants.includes(g));
  const removed = u.grants.filter((g) => !grants.includes(g as Permission));
  if (!added.length && !removed.length) return { added, removed };
  await db.update(s.users).set({ grants }).where(eq(s.users.id, u.id));
  const label = (p: string) => PERMISSIONS[p as Permission]?.label ?? p;
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "utilizador.permissoes",
    entityType: "utilizador",
    entityId: u.id,
    summary: [
      `Permissões de ${u.fullName}:`,
      added.length ? `concedeu ${added.map(label).join(", ")}` : null,
      removed.length ? `retirou ${removed.map(label).join(", ")}` : null,
    ]
      .filter(Boolean)
      .join(" "),
    metadata: { added, removed },
  });
  return { added, removed };
}

export async function setUserStatus(viewer: Viewer, userId: string, status: "activo" | "suspenso", reason = "") {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const u = await loadTarget(db, viewer, userId);
  if (u.status === status) return;
  if (status === "suspenso") {
    if (u.id === viewer.userId) throw new AdminError("Não pode suspender a sua própria conta.");
    if (!reason.trim()) throw new AdminError("Indique o motivo da suspensão.");
    if (u.role === "institution_admin") await assertAnotherAdmin(db, viewer.tenantId, u.id);
  }
  await db.transaction(async (tx) => {
    await tx.update(s.users).set({ status }).where(eq(s.users.id, u.id));
    if (status === "suspenso") await tx.delete(s.sessions).where(eq(s.sessions.userId, u.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: status === "suspenso" ? "utilizador.suspenso" : "utilizador.reactivado",
        entityType: "utilizador",
        entityId: u.id,
        summary:
          status === "suspenso"
            ? `Suspendeu a conta de ${u.fullName}: ${reason.trim()}`
            : `Reactivou a conta de ${u.fullName}`,
      },
      tx,
    );
  });
}

/** New one-time code: activates a new account, or resets the password of an active one. */
export async function issueAccessCode(viewer: Viewer, userId: string) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const u = await loadTarget(db, viewer, userId);
  if (u.status === "suspenso") throw new AdminError("Reactive a conta antes de gerar um código.");
  return db.transaction(async (tx) => {
    const result = await createActivation(tx, viewer.tenantId, u.id, viewer.userId);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "acesso.codigo",
        entityType: "utilizador",
        entityId: u.id,
        summary: `Gerou um código de acesso para ${u.fullName}`,
      },
      tx,
    );
    return result;
  });
}

/** Staff who hold permissions beyond their role. */
/** People with extra permissions or a limited âmbito: the exceptions to the role table. */
export async function listExtraGrants(viewer: Viewer) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const rows = await db
    .select({
      id: s.users.id,
      tenantId: s.users.tenantId,
      fullName: s.users.fullName,
      role: s.users.role,
      grants: s.users.grants,
      status: s.users.status,
      scopeFacultyId: s.users.scopeFacultyId,
      scopeCourseId: s.users.scopeCourseId,
    })
    .from(s.users)
    .where(
      and(
        eq(s.users.tenantId, viewer.tenantId),
        or(sql`jsonb_array_length(${s.users.grants}) > 0`, sql`${s.users.scopeFacultyId} is not null`, sql`${s.users.scopeCourseId} is not null`),
      ),
    )
    .orderBy(asc(s.users.fullName));
  return Promise.all(rows.map(async (r) => ({ ...r, scope: await scopeName(r) })));
}

/* ───────────── Âmbito ───────────── */

/** Faculties with their courses, for choosing a person's âmbito. */
export async function listScopeOptions(viewer: Viewer) {
  const db = await getDb();
  const [faculties, courses] = await Promise.all([
    db.select({ id: s.faculties.id, name: s.faculties.name }).from(s.faculties).where(eq(s.faculties.tenantId, viewer.tenantId)).orderBy(asc(s.faculties.name)),
    db
      .select({ id: s.courses.id, name: s.courses.name, facultyId: s.departments.facultyId })
      .from(s.courses)
      .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
      .where(eq(s.courses.tenantId, viewer.tenantId))
      .orderBy(asc(s.courses.name)),
  ]);
  return faculties.map((f) => ({ ...f, courses: courses.filter((c) => c.facultyId === f.id) }));
}

/** Parses "", "faculdade:<id>" or "curso:<id>" and checks it belongs to the university. */
async function resolveScope(db: DB, tenantId: string, value: string) {
  const none = { scopeFacultyId: null, scopeCourseId: null };
  if (!value) return none;
  const [kind, id] = value.split(":");
  const valid = /^[0-9a-f-]{36}$/i.test(id ?? "");
  if (kind === "faculdade" && valid) {
    const [f] = await db.select({ id: s.faculties.id }).from(s.faculties).where(and(eq(s.faculties.id, id), eq(s.faculties.tenantId, tenantId)));
    if (f) return { scopeFacultyId: f.id, scopeCourseId: null };
  }
  if (kind === "curso" && valid) {
    const [c] = await db.select({ id: s.courses.id }).from(s.courses).where(and(eq(s.courses.id, id), eq(s.courses.tenantId, tenantId)));
    if (c) return { scopeFacultyId: null, scopeCourseId: c.id };
  }
  throw new AdminError("Âmbito inválido.", { scope: "Escolha uma faculdade ou um curso da lista." });
}

/**
 * Limit a person to one faculty or course ("" = the whole university).
 * Takes effect on their next page: permissions are read on every request.
 * Returns the scope's name, or null for the whole university.
 */
export async function setScope(viewer: Viewer, userId: string, value: string) {
  assertCan(viewer, "admin.utilizadores");
  const db = await getDb();
  const u = await loadTarget(db, viewer, userId);
  if (!SCOPABLE_ROLES.includes(u.role)) {
    throw new AdminError(
      u.role === "student" ? "Estudantes não têm âmbito." : "Um administrador trabalha para toda a universidade; não pode ser limitado.",
    );
  }
  const next = await resolveScope(db, viewer.tenantId, value);
  const name = await scopeName({ tenantId: viewer.tenantId, ...next });
  if (next.scopeFacultyId === u.scopeFacultyId && next.scopeCourseId === u.scopeCourseId) return name;
  await db.update(s.users).set(next).where(eq(s.users.id, u.id));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "utilizador.ambito",
    entityType: "utilizador",
    entityId: u.id,
    summary: name ? `Limitou ${u.fullName} a: ${name}` : `Retirou o limite de âmbito de ${u.fullName} (toda a universidade)`,
    metadata: next,
  });
  return name;
}

/* ───────────── University settings ───────────── */

export async function getInstitution(viewer: Viewer) {
  assertCan(viewer, "admin.definicoes");
  const db = await getDb();
  const [inst] = await db.select().from(s.institutions).where(eq(s.institutions.id, viewer.tenantId));
  return inst;
}

export type InstitutionInput = {
  name: string;
  shortName: string;
  nif: string;
  email: string;
  phone: string;
  website: string;
  emailDomain: string;
  province: string;
  municipality: string;
  address: string;
  pautaVisibility: string;
  paymentReminderDays: number;
  lateFeePercent: number;
  /** YYYY-MM-DD, or "" when late fees are off. */
  lateFeeFrom?: string;
  /** Left out by callers that don't edit the attendance policy. */
  attendance?: AttendancePolicy;
  /** Students per invigilator in a test; 0 = not checked. Left out by callers that don't edit it. */
  studentsPerInvigilator?: number;
  /** Disciplinas em atraso allowed to move up a year. Left out by callers that don't edit it. */
  maxOwedToProgress?: number;
  /** Their credits allowed, and what is counted ("disciplinas", "creditos", "ambos"). Left out by callers that don't edit them. */
  maxOwedCreditsToProgress?: number;
  progressionBy?: string;
  /** The taxa de exame de recurso as typed ("2 500,00"; empty or 0 = none). Left out by callers that don't edit it. */
  recursoFee?: string;
  /** The época especial's fee, the same way. */
  especialFee?: string;
  /** Whether only students who paid may have an exam grade entered. Left out by callers that don't edit it. */
  resitFeeRequired?: boolean;
  /** Kinds of charge taken only in full (src/lib/finance.ts); empty = any part. Left out by callers that don't edit it. */
  fullPaymentKinds?: string[];
  /** The bank accounts as typed, in order (empty rows dropped). Left out by callers that don't edit them. */
  bankAccounts?: BankAccountInput[];
};

const FIELD_LABEL: Record<string, string> = {
  name: "nome",
  shortName: "sigla",
  nif: "NIF",
  email: "email",
  phone: "telefone",
  website: "website",
  emailDomain: "domínio de email",
  province: "província",
  municipality: "município",
  address: "morada",
  pautaVisibility: "visibilidade das pautas",
  paymentReminderDays: "aviso de pagamento",
  lateFeePercent: "multa por atraso",
  lateFeeFrom: "início das multas",
  attendanceMinPercent: "assiduidade mínima",
  attendanceWarningPercent: "aviso de assiduidade",
  attendanceLatesPerAbsence: "atrasos por falta",
  attendanceEditDays: "prazo de correcção das presenças",
  studentsPerInvigilator: "estudantes por vigilante",
  maxOwedToProgress: "disciplinas em atraso para transitar",
  maxOwedCreditsToProgress: "créditos em atraso para transitar",
  progressionBy: "regra de transição",
  recursoFeeCents: "taxa de recurso",
  especialFeeCents: "taxa da época especial",
  resitFeeRequired: "pagamento antes do exame",
  bankAccounts: "contas bancárias",
  fullPaymentKinds: "pagamento por inteiro",
};

export async function saveInstitution(viewer: Viewer, input: InstitutionInput) {
  assertCan(viewer, "admin.definicoes");
  const errors: Record<string, string> = {};
  const t = (v: string) => v.trim();
  if (t(input.name).length < 5) errors.name = "Indique o nome da universidade.";
  if (!/^[\p{L}\d .-]{2,20}$/u.test(t(input.shortName))) errors.shortName = "Sigla de 2 a 20 caracteres.";
  if (t(input.nif) && !/^\d{10}$/.test(t(input.nif))) errors.nif = "O NIF de uma instituição tem 10 dígitos.";
  if (t(input.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(input.email))) errors.email = "Email inválido.";
  const phone = t(input.phone) ? (normalizePhone(input.phone) ?? (/^\+?244\s?2\d{8}$/.test(input.phone.replace(/\s/g, "")) ? `+244${input.phone.replace(/\D/g, "").slice(-9)}` : null)) : null;
  if (t(input.phone) && !phone) errors.phone = "Telefone angolano inválido.";
  const domain = t(input.emailDomain).toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) errors.emailDomain = "Domínio inválido (ex.: universidade.ao).";
  if (t(input.province) && !PROVINCES.includes(input.province as (typeof PROVINCES)[number])) errors.province = "Província desconhecida.";
  if (!["nome", "numero", "apenas_proprio"].includes(input.pautaVisibility)) errors.pautaVisibility = "Escolha uma opção.";
  if (!Number.isInteger(input.paymentReminderDays) || input.paymentReminderDays < 0 || input.paymentReminderDays > 30) {
    errors.paymentReminderDays = "Entre 0 e 30 dias.";
  }
  if (!Number.isFinite(input.lateFeePercent) || input.lateFeePercent < 0 || input.lateFeePercent > 100) {
    errors.lateFeePercent = "Entre 0 e 100%.";
  }
  const lateFeeFrom = t(input.lateFeeFrom ?? "");
  if (lateFeeFrom && !/^\d{4}-\d{2}-\d{2}$/.test(lateFeeFrom)) errors.lateFeeFrom = "Data inválida.";
  else if (input.lateFeePercent > 0 && !lateFeeFrom) {
    errors.lateFeeFrom = "Indique a partir de que prazo se aplicam multas, para não multar dívidas antigas de uma vez.";
  }
  if (input.attendance) Object.assign(errors, validateAttendancePolicy(input.attendance));
  const perInvigilator = input.studentsPerInvigilator;
  if (perInvigilator !== undefined && (!Number.isInteger(perInvigilator) || perInvigilator < 0 || perInvigilator > 500)) {
    errors.studentsPerInvigilator = "Entre 0 e 500 estudantes (0 = não verificar).";
  }
  const maxOwed = input.maxOwedToProgress;
  if (maxOwed !== undefined && (!Number.isInteger(maxOwed) || maxOwed < 0 || maxOwed > 20)) {
    errors.maxOwedToProgress = `Entre 0 e ${MAX_OWED_LIMIT} disciplinas.`;
  }
  const maxCredits = input.maxOwedCreditsToProgress;
  if (maxCredits !== undefined && (!Number.isInteger(maxCredits) || maxCredits < 0 || maxCredits > MAX_OWED_CREDITS_LIMIT)) {
    errors.maxOwedCreditsToProgress = `Entre 0 e ${MAX_OWED_CREDITS_LIMIT} créditos.`;
  }
  const by = input.progressionBy;
  if (by !== undefined && !PROGRESSION_BY.includes(by as ProgressionBy)) errors.progressionBy = "Escolha o que conta para transitar.";
  const recursoFee = input.recursoFee === undefined ? undefined : parseRecursoFee(input.recursoFee);
  if (recursoFee === null) errors.recursoFee = "Valor em kwanzas, de 0 a 1 000 000 (vazio ou 0 = sem taxa).";
  const especialFee = input.especialFee === undefined ? undefined : parseRecursoFee(input.especialFee);
  if (especialFee === null) errors.especialFee = "Valor em kwanzas, de 0 a 1 000 000 (vazio ou 0 = sem taxa).";
  const wholeKinds = input.fullPaymentKinds;
  if (wholeKinds && wholeKinds.some((k) => !INVOICE_KINDS.includes(k as InvoiceKind))) errors.fullPaymentKinds = "Escolha os tipos de cobrança da lista.";
  const banks = input.bankAccounts ? parseBankAccounts(input.bankAccounts) : null;
  if (banks) Object.assign(errors, banks.errors);
  if (Object.keys(errors).length) throw new AdminError("Corrija os campos assinalados.", errors);

  const db = await getDb();
  const [before] = await db.select().from(s.institutions).where(eq(s.institutions.id, viewer.tenantId));
  const settings: InstitutionSettings = {
    ...before.settings,
    pautaVisibility: input.pautaVisibility as InstitutionSettings["pautaVisibility"],
    paymentReminderDays: input.paymentReminderDays,
    lateFeePercent: input.lateFeePercent,
    lateFeeFrom: input.lateFeePercent > 0 ? lateFeeFrom : null,
    ...(input.attendance && {
      attendanceMinPercent: input.attendance.minPercent,
      attendanceWarningPercent: input.attendance.warningPercent,
      attendanceLatesPerAbsence: input.attendance.latesPerAbsence,
      attendanceEditDays: input.attendance.editDays,
    }),
    ...(perInvigilator !== undefined && { studentsPerInvigilator: perInvigilator }),
    ...(maxOwed !== undefined && { maxOwedToProgress: maxOwed }),
    ...(maxCredits !== undefined && { maxOwedCreditsToProgress: maxCredits }),
    ...(by !== undefined && { progressionBy: by as ProgressionBy }),
    ...(typeof recursoFee === "number" && { recursoFeeCents: recursoFee }),
    ...(typeof especialFee === "number" && { especialFeeCents: especialFee }),
    ...(input.resitFeeRequired !== undefined && { resitFeeRequired: input.resitFeeRequired }),
    ...(banks && { bankAccounts: banks.accounts }),
    ...(wholeKinds && { fullPaymentKinds: fullPaymentKinds({ fullPaymentKinds: wholeKinds }) }),
  };
  const next = {
    name: t(input.name),
    shortName: t(input.shortName),
    nif: t(input.nif) || null,
    email: t(input.email).toLowerCase() || null,
    phone,
    website: t(input.website) || null,
    emailDomain: domain,
    province: t(input.province) || null,
    municipality: t(input.municipality) || null,
    address: t(input.address) || null,
  };
  const changed = [
    ...Object.entries(next)
      .filter(([k, v]) => (before as Record<string, unknown>)[k] !== v)
      .map(([k]) => k),
    ...(
      [
        "pautaVisibility",
        "paymentReminderDays",
        "lateFeePercent",
        "lateFeeFrom",
        "attendanceMinPercent",
        "attendanceWarningPercent",
        "attendanceLatesPerAbsence",
        "attendanceEditDays",
        "studentsPerInvigilator",
        "maxOwedToProgress",
        "maxOwedCreditsToProgress",
        "progressionBy",
        "recursoFeeCents",
        "especialFeeCents",
        "resitFeeRequired",
        "fullPaymentKinds",
      ] as const
    ).filter((k) => {
      // A rule never set is off (or its default): saving it so changes nothing.
      const value = (v: InstitutionSettings) =>
        k === "resitFeeRequired"
          ? Boolean(v[k])
          : k === "progressionBy"
            ? progressionRule(v).by
            : k === "maxOwedCreditsToProgress"
              ? progressionRule(v).maxCredits
              : k === "fullPaymentKinds"
                ? fullPaymentKinds(v).join(",")
                : (v[k] ?? null);
      return value(before.settings) !== value(settings);
    }),
    ...(sameAccounts(bankAccounts(before.settings), bankAccounts(settings)) ? [] : ["bankAccounts"]),
  ];
  if (!changed.length) return [];
  await db.update(s.institutions).set({ ...next, settings }).where(eq(s.institutions.id, viewer.tenantId));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "definicoes.alteradas",
    entityType: "universidade",
    entityId: viewer.tenantId,
    summary: `Alterou os dados da universidade: ${changed.map((k) => FIELD_LABEL[k] ?? k).join(", ")}`,
    metadata: { changed },
  });
  return changed;
}

/* ───────────── Activity ───────────── */

export type ActivityEntry = {
  id: string;
  at: Date;
  actor: string | null;
  action: string;
  summary: string;
  href: string | null;
  group: AuditGroup | "pautas";
};

const GRADE_VERB = {
  alteracao: "Alterou uma nota em",
  submissao: "Submeteu a pauta de",
  validacao: "Validou a pauta de",
  publicacao: "Publicou a pauta de",
  devolucao: "Devolveu ao docente a pauta de",
} as const;

function groupOf(action: string): AuditGroup {
  const hit = (Object.entries(AUDIT_GROUPS) as [AuditGroup, { prefixes: readonly string[] }][]).find(([, g]) =>
    g.prefixes.some((p) => action.startsWith(p)),
  );
  return hit?.[0] ?? "definicoes";
}

/**
 * The general log merged with grade workflow events (grade_audit_log).
 * First-time grade entry is left out: it is one row per student and would
 * drown everything else; corrections (with their reason) are kept.
 */
export async function listActivity(
  viewer: Viewer,
  opts: { group?: AuditGroup | null; before?: Date | null; limit?: number } = {},
): Promise<{ entries: ActivityEntry[]; more: boolean }> {
  assertCan(viewer, "admin.actividade");
  const db = await getDb();
  const limit = opts.limit ?? 50;
  const group = opts.group ?? null;

  const general =
    group === "pautas"
      ? []
      : await db
          .select({
            id: s.auditLog.id,
            at: s.auditLog.createdAt,
            actor: s.users.fullName,
            action: s.auditLog.action,
            summary: s.auditLog.summary,
            entityType: s.auditLog.entityType,
            entityId: s.auditLog.entityId,
          })
          .from(s.auditLog)
          .leftJoin(s.users, eq(s.users.id, s.auditLog.actorUserId))
          .where(
            and(
              eq(s.auditLog.tenantId, viewer.tenantId),
              opts.before ? lt(s.auditLog.createdAt, opts.before) : undefined,
              group
                ? or(...AUDIT_GROUPS[group].prefixes.map((p) => sql`${s.auditLog.action} like ${p + "%"}`))
                : undefined,
            ),
          )
          .orderBy(desc(s.auditLog.createdAt))
          .limit(limit + 1);

  const grades =
    group && group !== "pautas"
      ? []
      : await db
          .select({
            id: s.gradeAuditLog.id,
            at: s.gradeAuditLog.createdAt,
            actor: s.users.fullName,
            action: s.gradeAuditLog.action,
            reason: s.gradeAuditLog.reason,
            sheetId: s.gradeAuditLog.gradeSheetId,
            discipline: s.disciplines.name,
            classCode: s.classGroups.code,
          })
          .from(s.gradeAuditLog)
          .innerJoin(s.users, eq(s.users.id, s.gradeAuditLog.actorUserId))
          .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.gradeAuditLog.gradeSheetId))
          .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
          .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
          .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
          .where(
            and(
              eq(s.gradeAuditLog.tenantId, viewer.tenantId),
              // Entering marks is routine; a turma change and a removal from the época especial are already in the log, with their reasons.
              notInArray(s.gradeAuditLog.action, ["lancamento", "transferencia", "remocao"]),
              opts.before ? lt(s.gradeAuditLog.createdAt, opts.before) : undefined,
            ),
          )
          .orderBy(desc(s.gradeAuditLog.createdAt))
          .limit(limit + 1);

  const hrefFor = (type: string | null, id: string | null) =>
    !id
      ? null
      : type === "utilizador"
        ? `/admin/utilizadores/${id}`
        : type === "estudante"
          ? `/academico/estudantes/${id}`
          : type === "pagamento"
            ? `/tesouraria/recibos/${id}`
            : type === "aula"
              ? `/academico/presencas/aulas/${id}`
              : type === "documento"
                ? `/academico/documentos/${id}`
                : type === "horario"
                  ? `/academico/horarios?turma=${id}`
                  : type === "sala"
                    ? "/academico/horarios/salas"
                    : type === "docente"
                      ? "/academico/horarios/docentes"
                      : null;

  const entries: ActivityEntry[] = [
    ...general.map((g) => ({
      id: g.id,
      at: g.at,
      actor: g.actor,
      action: g.action,
      summary: g.summary,
      href: hrefFor(g.entityType, g.entityId),
      group: groupOf(g.action),
    })),
    ...grades.map((g) => ({
      id: g.id,
      at: g.at,
      actor: g.actor,
      action: `pauta.${g.action}`,
      summary: `${GRADE_VERB[g.action as keyof typeof GRADE_VERB] ?? g.action} ${g.discipline} (${g.classCode})${g.reason ? `: ${g.reason}` : ""}`,
      href: `/academico/pautas/${g.sheetId}`,
      group: "pautas" as const,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return { entries: entries.slice(0, limit), more: entries.length > limit };
}

