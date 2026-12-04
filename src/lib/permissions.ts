/**
 * Who may do what. Each role has default permissions; the administrator can
 * grant extra permissions to individual staff members (users.grants), for
 * example letting one docente validate pautas. Managing users is reserved to
 * the administrator role so nobody can grant themselves more power.
 *
 * A person can also be limited to one faculty or one course (their âmbito).
 * A limited person keeps only the permissions that make sense inside it
 * (SCOPABLE) and exercises them only there: the data layer filters by the
 * scope (src/lib/dal/scope.ts). University-wide powers need no limit.
 *
 * Pure module, safe on client and server.
 */
import type { userRole } from "@/db/schema";

export type Role = (typeof userRole.enumValues)[number];

export const PERMISSIONS = {
  "pautas.validar": { group: "Pautas", label: "Validar e devolver pautas", hint: "Rever as pautas submetidas pelos docentes." },
  "pautas.publicar": { group: "Pautas", label: "Publicar pautas", hint: "Tornar as notas visíveis aos estudantes." },
  "regulamento.editar": { group: "Pautas", label: "Alterar o regulamento de avaliação", hint: "Escala, ponderações e regras de exame." },
  "presencas.consultar": {
    group: "Presenças",
    label: "Consultar presenças",
    hint: "Ver as presenças de todas as disciplinas, os estudantes perto do limite e exportar relatórios.",
  },
  "presencas.gerir": {
    group: "Presenças",
    label: "Corrigir presenças e decidir justificações",
    hint: "Alterar presenças já submetidas, com motivo, e aceitar ou recusar pedidos de justificação de faltas.",
  },
  "estudantes.registar": { group: "Secretaria", label: "Registar estudantes", hint: "Registo, importação e códigos de acesso de estudantes." },
  "documentos.emitir": {
    group: "Secretaria",
    label: "Tratar pedidos de documentos",
    hint: "Preparar, emitir, recusar e entregar declarações e certificados.",
  },
  "horarios.gerir": {
    group: "Secretaria",
    label: "Gerir horários e calendário de provas",
    hint: "Aulas semanais das turmas e datas de frequências e exames.",
  },
  "propinas.editar": { group: "Tesouraria", label: "Definir planos de propinas", hint: "Valores de matrícula e propina por curso." },
  "pagamentos.registar": {
    group: "Tesouraria",
    label: "Registar pagamentos",
    hint: "Receber pagamentos, emitir recibos e consultar a conta corrente dos estudantes.",
  },
  "pagamentos.anular": {
    group: "Tesouraria",
    label: "Anular pagamentos",
    hint: "Reverter um pagamento registado por engano, com motivo. O registo original fica guardado.",
  },
  "facturas.anular": {
    group: "Tesouraria",
    label: "Anular cobranças",
    hint: "Cancelar uma propina, matrícula ou multa que não tenha pagamentos, com motivo.",
  },
  "tesouraria.relatorios": {
    group: "Tesouraria",
    label: "Ver relatórios da tesouraria",
    hint: "Dívidas, fecho de caixa diário e totais por meio de pagamento.",
  },
  "admin.estrutura": { group: "Administração", label: "Gerir a estrutura académica", hint: "Faculdades, cursos, plano curricular, calendário e turmas." },
  "admin.definicoes": { group: "Administração", label: "Alterar os dados da universidade", hint: "Identificação, contactos e regras gerais." },
  "admin.actividade": { group: "Administração", label: "Ver o registo de actividade", hint: "Quem fez o quê e quando." },
  "admin.utilizadores": { group: "Administração", label: "Gerir utilizadores e permissões", hint: "Exclusivo do papel de administrador." },
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_LABEL: Record<Role, string> = {
  student: "Estudante",
  lecturer: "Docente",
  academic_admin: "Secretaria académica",
  finance: "Tesouraria",
  institution_admin: "Administrador",
};

export const ROLE_HINT: Record<Role, string> = {
  student: "Acede ao portal do estudante.",
  lecturer: "Lança as notas e as presenças das disciplinas que lecciona.",
  academic_admin: "Regista estudantes, valida e publica pautas, acompanha as presenças.",
  finance: "Recebe pagamentos, emite recibos e gere os planos de propinas.",
  institution_admin: "Controla utilizadores, permissões, estrutura e definições.",
};

export const STAFF_ROLES = ["lecturer", "academic_admin", "finance", "institution_admin"] as const satisfies Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  student: [],
  lecturer: [],
  academic_admin: [
    "pautas.validar",
    "pautas.publicar",
    "regulamento.editar",
    "estudantes.registar",
    "propinas.editar",
    "presencas.consultar",
    "presencas.gerir",
    "documentos.emitir",
    "horarios.gerir",
  ],
  // Reversing payments and cancelling charges are granted individually (e.g. to
  // the head of the Tesouraria): role defaults can only be added to, never
  // taken away, so they hold what every cashier needs and nothing more.
  finance: ["propinas.editar", "pagamentos.registar", "tesouraria.relatorios"],
  institution_admin: ALL_PERMISSIONS,
};

/** Permissions the administrator may grant individually. */
export const GRANTABLE: readonly Permission[] = ALL_PERMISSIONS.filter((p) => p !== "admin.utilizadores");

/** Permissions that can be exercised inside one faculty or course. */
export const SCOPABLE: readonly Permission[] = [
  "pautas.validar",
  "pautas.publicar",
  "presencas.consultar",
  "presencas.gerir",
  "estudantes.registar",
  "documentos.emitir",
  "horarios.gerir",
  "propinas.editar",
  "pagamentos.registar",
  "pagamentos.anular",
  "facturas.anular",
  "tesouraria.relatorios",
];

/** Roles that may be limited to a faculty or course. */
export const SCOPABLE_ROLES: readonly Role[] = ["lecturer", "academic_admin", "finance"];

export type PermissionSubject = {
  role: Role;
  grants?: readonly string[] | null;
  scopeFacultyId?: string | null;
  scopeCourseId?: string | null;
};

export function isScoped(subject: PermissionSubject) {
  return !!(subject.scopeFacultyId || subject.scopeCourseId);
}

export function can(subject: PermissionSubject, permission: Permission) {
  if (isScoped(subject) && !SCOPABLE.includes(permission)) return false;
  return ROLE_PERMISSIONS[subject.role].includes(permission) || (subject.role !== "student" && !!subject.grants?.includes(permission));
}

export function canAny(subject: PermissionSubject, permissions: readonly Permission[]) {
  return permissions.some((p) => can(subject, p));
}

export function effectivePermissions(subject: PermissionSubject) {
  return ALL_PERMISSIONS.filter((p) => can(subject, p));
}

/** Keep only grants that are valid for this role and not already implied by it. */
export function cleanGrants(role: Role, grants: readonly string[]): Permission[] {
  if (role === "student") return [];
  return GRANTABLE.filter((p) => grants.includes(p) && !ROLE_PERMISSIONS[role].includes(p));
}

export const ACADEMIC_AREA_PERMISSIONS: readonly Permission[] = [
  "pautas.validar",
  "pautas.publicar",
  "presencas.consultar",
  "presencas.gerir",
  "regulamento.editar",
  "estudantes.registar",
  "documentos.emitir",
  "horarios.gerir",
  "propinas.editar",
];
export const ADMIN_AREA_PERMISSIONS: readonly Permission[] = [
  "admin.utilizadores",
  "admin.estrutura",
  "admin.definicoes",
  "admin.actividade",
];

/** Where a user lands after signing in. */
export function homeFor(subject: PermissionSubject): string {
  switch (subject.role) {
    case "student":
      return "/estudante";
    case "lecturer":
      return "/docente";
    case "institution_admin":
      return "/admin";
    case "finance":
      return tesourariaHomeFor(subject) ?? "/academico/propinas";
    case "academic_admin":
      return "/academico";
  }
}

/** The first page of the academic area this user may open. */
export function academicHomeFor(subject: PermissionSubject): string | null {
  if (canAny(subject, ["pautas.validar", "pautas.publicar"])) return "/academico";
  if (can(subject, "estudantes.registar")) return "/academico/estudantes";
  if (canAny(subject, ["presencas.consultar", "presencas.gerir"])) return "/academico/presencas";
  if (can(subject, "documentos.emitir")) return "/academico/documentos";
  if (can(subject, "horarios.gerir")) return "/academico/horarios";
  if (can(subject, "propinas.editar")) return "/academico/propinas";
  if (can(subject, "regulamento.editar")) return "/academico/regulamento";
  return null;
}

/** The first page of the Tesouraria this user may open. */
export function tesourariaHomeFor(subject: PermissionSubject): string | null {
  if (canAny(subject, ["pagamentos.registar", "pagamentos.anular", "facturas.anular"])) return "/tesouraria";
  if (can(subject, "tesouraria.relatorios")) return "/tesouraria/dividas";
  return null;
}

export function adminHomeFor(subject: PermissionSubject): string | null {
  if (can(subject, "admin.utilizadores")) return "/admin";
  if (can(subject, "admin.estrutura")) return "/admin/estrutura";
  if (can(subject, "admin.definicoes")) return "/admin/definicoes";
  if (can(subject, "admin.actividade")) return "/admin/actividade";
  return null;
}
