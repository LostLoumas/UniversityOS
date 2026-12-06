"use server";

import { revalidatePath } from "next/cache";
import { ALL_PORTALS, revalidatePortals } from "@/lib/revalidate";
import { requirePermission } from "@/lib/auth";
import { MAX_BANK_ACCOUNTS } from "@/lib/bank";
import {
  AdminError,
  changeRole,
  createStaffUser,
  issueAccessCode,
  saveInstitution,
  setGrants,
  setScope,
  setUserStatus,
} from "@/lib/dal/admin";
import type { FormState } from "@/lib/form-state";
import { ROLE_LABEL, type StaffRole } from "@/lib/permissions";

const str = (form: FormData, k: string) => String(form.get(k) ?? "");

async function run(fn: () => Promise<unknown>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AdminError) return { error: e.message, fieldErrors: e.fieldErrors, at: Date.now() };
    throw e;
  }
  revalidatePath("/admin", "layout");
  return { ok, at: Date.now() };
}

/* ───────────── New staff account ───────────── */

export type StaffValues = Record<"fullName" | "emailLocal" | "role" | "phone" | "biNumber" | "departmentId" | "academicTitle" | "staffNumber" | "scope", string>;

export type CreateStaffState = {
  values?: StaffValues;
  error?: string;
  fieldErrors?: Record<string, string>;
  created?: {
    userId: string;
    fullName: string;
    email: string;
    roleLabel: string;
    staffNumber: string | null;
    code: string;
    expiresAt: string;
  };
};

export async function createStaffAction(_: CreateStaffState, form: FormData): Promise<CreateStaffState> {
  const viewer = await requirePermission("admin.utilizadores");
  const values: StaffValues = {
    fullName: str(form, "fullName"),
    emailLocal: str(form, "emailLocal"),
    role: str(form, "role"),
    phone: str(form, "phone"),
    biNumber: str(form, "biNumber"),
    departmentId: str(form, "departmentId"),
    academicTitle: str(form, "academicTitle"),
    staffNumber: str(form, "staffNumber"),
    scope: str(form, "scope"),
  };
  try {
    const c = await createStaffUser(viewer, { ...values, grants: form.getAll("grants").map(String) });
    revalidatePath("/admin", "layout");
    return {
      created: {
        userId: c.userId,
        fullName: c.fullName,
        email: c.email,
        roleLabel: ROLE_LABEL[c.role as StaffRole],
        staffNumber: c.staffNumber,
        code: c.activationCode,
        expiresAt: c.activationExpiresAt.toISOString(),
      },
    };
  } catch (e) {
    if (e instanceof AdminError) return { values, error: e.message, fieldErrors: e.fieldErrors };
    throw e;
  }
}

/* ───────────── Changes to one user ───────────── */

export async function changeRoleAction(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.utilizadores");
  return run(() => changeRole(viewer, userId, str(form, "role")), "Papel alterado. As sessões abertas desta pessoa terminaram.");
}

export async function setGrantsAction(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.utilizadores");
  return run(() => setGrants(viewer, userId, form.getAll("grants").map(String)), "Permissões guardadas.");
}

export async function setScopeAction(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.utilizadores");
  let name: string | null = null;
  const result = await run(async () => {
    name = await setScope(viewer, userId, str(form, "scope"));
  }, "Âmbito guardado.");
  if (result.ok) result.ok = name ? `Âmbito guardado: ${name}.` : "Âmbito guardado: toda a universidade.";
  return result;
}

export async function suspendAction(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.utilizadores");
  return run(() => setUserStatus(viewer, userId, "suspenso", str(form, "reason")), "Conta suspensa.");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function reactivateAction(userId: string, _: FormState): Promise<FormState> {
  const viewer = await requirePermission("admin.utilizadores");
  return run(() => setUserStatus(viewer, userId, "activo"), "Conta reactivada.");
}

export type CodeState = { error?: string; code?: string; expiresAt?: string };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function issueCodeAction(userId: string, _: CodeState): Promise<CodeState> {
  const viewer = await requirePermission("admin.utilizadores");
  try {
    const { code, expiresAt } = await issueAccessCode(viewer, userId);
    revalidatePath("/admin", "layout");
    return { code, expiresAt: expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof AdminError) return { error: e.message };
    throw e;
  }
}

/* ───────────── University settings ───────────── */

export async function saveInstitutionAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  let changed: string[] = [];
  const result = await run(async () => {
    changed = await saveInstitution(viewer, {
      name: str(form, "name"),
      shortName: str(form, "shortName"),
      nif: str(form, "nif"),
      email: str(form, "email"),
      phone: str(form, "phone"),
      website: str(form, "website"),
      emailDomain: str(form, "emailDomain"),
      province: str(form, "province"),
      municipality: str(form, "municipality"),
      address: str(form, "address"),
      pautaVisibility: str(form, "pautaVisibility"),
      paymentReminderDays: Number(str(form, "paymentReminderDays") || "0"),
      lateFeePercent: Number(str(form, "lateFeePercent").replace(",", ".") || "0"),
      lateFeeFrom: str(form, "lateFeeFrom"),
      attendance: {
        minPercent: Number(str(form, "attendanceMinPercent") || "NaN"),
        warningPercent: Number(str(form, "attendanceWarningPercent") || "NaN"),
        latesPerAbsence: Number(str(form, "attendanceLatesPerAbsence") || "NaN"),
        editDays: Number(str(form, "attendanceEditDays") || "NaN"),
      },
      studentsPerInvigilator: Number(str(form, "studentsPerInvigilator") || "NaN"),
      maxOwedToProgress: Number(str(form, "maxOwedToProgress") || "NaN"),
      maxOwedCreditsToProgress: Number(str(form, "maxOwedCreditsToProgress") || "NaN"),
      progressionBy: str(form, "progressionBy"),
      recursoFee: str(form, "recursoFee"),
      especialFee: str(form, "especialFee"),
      resitFeeRequired: form.get("resitFeeRequired") === "on",
      fullPaymentKinds: form.getAll("fullPaymentKinds").map(String),
      bankAccounts: Array.from({ length: MAX_BANK_ACCOUNTS }, (_, i) => ({
        bank: str(form, `bank_${i}`),
        iban: str(form, `iban_${i}`),
        holder: str(form, `holder_${i}`),
      })),
    });
  }, "Definições guardadas.");
  if (result.ok && changed.length === 0) return { ok: "Nada a alterar.", at: Date.now() };
  // The institution's name, fee and attendance rules show in every portal and on the public document check.
  if (result.ok) revalidatePortals(ALL_PORTALS, ["/verificar"]);
  return result;
}
