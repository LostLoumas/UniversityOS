"use server";

import { redirect } from "next/navigation";
import { clientIp } from "@/lib/request";
import { LIMITS, minutesBlocked, recordFailure, throttleKey } from "@/lib/dal/throttle";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseRecursoFee } from "@/lib/recurso-fee";
import { createSession, requirePermission } from "@/lib/auth";
import {
  activateAccount,
  getRegistrationContext,
  previewImport,
  registerStudents,
  RegistrationError,
  reissueActivation,
  saveFeePlan,
  type ImportPreviewRow,
  type RegisteredStudent,
} from "@/lib/dal/registration";
import { STUDENT_COLUMNS, validateStudentRow, type FieldErrors, type StudentRowInput } from "@/lib/registration";
import { tenantSlug } from "@/lib/config";

/** What a printed slip needs. Lives only in the action's response, never in a URL. */
export type Slip = Omit<RegisteredStudent, "activationExpiresAt" | "studentId"> & {
  studentId: string;
  activationExpiresAt: string;
};
const toSlip = (r: RegisteredStudent): Slip => ({ ...r, activationExpiresAt: r.activationExpiresAt.toISOString() });

/* ───────────── One student ───────────── */

export type RegisterState = {
  values?: StudentRowInput;
  generateFees?: boolean;
  errors?: FieldErrors;
  error?: string;
  slip?: Slip;
};

export async function registerStudentAction(_: RegisterState, form: FormData): Promise<RegisterState> {
  const viewer = await requirePermission("estudantes.registar");
  const values = Object.fromEntries(
    STUDENT_COLUMNS.map((c) => [c.key, String(form.get(c.key) ?? "")]),
  ) as StudentRowInput;
  const generateFees = form.get("generateFees") === "on";

  const ctx = await getRegistrationContext(viewer);
  const parsed = validateStudentRow(values, ctx);
  if (!parsed.ok) return { values, generateFees, errors: parsed.errors, error: "Corrija os campos assinalados." };

  try {
    const [result] = await registerStudents(viewer, [parsed.data], { generateFees });
    revalidatePath("/academico/estudantes");
    return { slip: toSlip(result) };
  } catch (e) {
    if (e instanceof RegistrationError) {
      return { values, generateFees, errors: e.rowErrors[0]?.errors, error: e.message };
    }
    throw e;
  }
}

/* ───────────── Spreadsheet import ───────────── */

const MAX_BYTES = 900_000;
const MAX_ROWS = 1000;

/** Excel on Windows saves CSV as Windows-1252 unless "CSV UTF-8" is chosen. Accept both. */
async function readCsv(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

export type ImportState = {
  fileName?: string;
  csv?: string;
  error?: string;
  missing?: string[];
  unknown?: string[];
  rows?: ImportPreviewRow[];
  validCount?: number;
  slips?: Slip[];
};

export async function previewImportAction(_: ImportState, form: FormData): Promise<ImportState> {
  const viewer = await requirePermission("estudantes.registar");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha o ficheiro CSV com os estudantes." };
  if (file.size > MAX_BYTES) return { error: "O ficheiro é demasiado grande. Divida-o em ficheiros até 1000 estudantes." };
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return { error: "Formato não suportado. No Excel, use Ficheiro → Guardar como → CSV (separado por vírgulas ou ponto e vírgula)." };
  }
  const csv = await readCsv(file);
  const preview = await previewImport(viewer, csv);
  if (preview.rows.length === 0) return { fileName: file.name, error: "O ficheiro não tem linhas de estudantes." };
  if (preview.rows.length > MAX_ROWS) return { fileName: file.name, error: `Máximo de ${MAX_ROWS} estudantes por ficheiro.` };
  return { fileName: file.name, csv, ...preview };
}

/** Re-validates the same file on the server and registers every valid row in one transaction. */
export async function importStudentsAction(prev: ImportState, form: FormData): Promise<ImportState> {
  const viewer = await requirePermission("estudantes.registar");
  const csv = String(form.get("csv") ?? "");
  const generateFees = form.get("generateFees") === "on";
  const preview = await previewImport(viewer, csv);
  const valid = preview.rows.filter((r) => r.data).map((r) => r.data!);
  if (valid.length === 0) return { ...prev, error: "Não há linhas válidas para registar." };
  try {
    const results = await registerStudents(viewer, valid, { generateFees });
    revalidatePath("/academico/estudantes");
    return { fileName: prev.fileName, slips: results.map(toSlip), validCount: results.length, rows: preview.rows };
  } catch (e) {
    if (e instanceof RegistrationError) return { ...prev, error: `${e.message} Nenhum estudante foi registado.` };
    throw e;
  }
}

/* ───────────── New activation code ───────────── */

export type ReissueState = { error?: string; code?: string; expiresAt?: string };

export async function reissueActivationAction(_: ReissueState, form: FormData): Promise<ReissueState> {
  const viewer = await requirePermission("estudantes.registar");
  try {
    const { code, expiresAt } = await reissueActivation(viewer, String(form.get("studentId")));
    revalidatePath("/academico/estudantes", "layout");
    return { code, expiresAt: expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof RegistrationError) return { error: e.message };
    throw e;
  }
}

/* ───────────── Fee plans ───────────── */

export type FeePlanState = { ok?: string; error?: string };

const kz = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/[\s .]/g, "").replace(",", ".") : v),
  z.coerce.number().min(0).max(100_000_000),
);
const FeePlanForm = z.object({
  courseId: z.uuid(),
  enrollmentFee: kz,
  monthlyFee: kz,
  firstMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  instalments: z.coerce.number().int().min(1).max(12),
  dueDay: z.coerce.number().int().min(1).max(28),
  recursoFee: z.string().optional(),
  especialFee: z.string().optional(),
});

export async function saveFeePlanAction(_: FeePlanState, form: FormData): Promise<FeePlanState> {
  const viewer = await requirePermission("propinas.editar");
  const parsed = FeePlanForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Verifique os valores (montantes em Kz, dia de vencimento entre 1 e 28)." };
  const { enrollmentFee, monthlyFee, recursoFee, especialFee, ...rest } = parsed.data;
  // Empty: the university's fee (Definições); 0: none for this course.
  const own = (v: string | undefined) => (v?.trim() ? parseRecursoFee(v) : null);
  const recursoFeeCents = own(recursoFee);
  const especialFeeCents = own(especialFee);
  if (recursoFeeCents === null && recursoFee?.trim()) return { error: "Taxa de recurso: valor em kwanzas, de 0 a 1 000 000 (vazio = a da universidade)." };
  if (especialFeeCents === null && especialFee?.trim()) return { error: "Taxa da época especial: valor em kwanzas, de 0 a 1 000 000 (vazio = a da universidade)." };
  try {
    await saveFeePlan(viewer, {
      ...rest,
      enrollmentFeeCents: Math.round(enrollmentFee * 100),
      monthlyFeeCents: Math.round(monthlyFee * 100),
      recursoFeeCents,
      especialFeeCents,
    });
  } catch (e) {
    if (e instanceof RegistrationError) return { error: e.message };
    throw e;
  }
  revalidatePath("/academico/propinas");
  return { ok: "Plano guardado. Aplica-se aos estudantes registados a partir de agora." };
}

/* ───────────── Activation (public) ───────────── */

export type ActivateState = { error?: string; identifier?: string; biNumber?: string };

export async function activateAccountAction(_: ActivateState, form: FormData): Promise<ActivateState> {
  const input = {
    identifier: String(form.get("identifier") ?? ""),
    biNumber: String(form.get("biNumber") ?? ""),
    code: String(form.get("code") ?? ""),
    password: String(form.get("password") ?? ""),
    passwordConfirm: String(form.get("passwordConfirm") ?? ""),
  };
  const ip = await clientIp();
  const keys = ip ? [throttleKey("activacao:ip", ip, LIMITS.activationIp)] : [];
  const wait = await minutesBlocked(keys);
  if (wait > 0) {
    return {
      error: `Demasiadas tentativas falhadas. Tente de novo dentro de ${wait === 1 ? "1 minuto" : `${wait} minutos`}.`,
      identifier: input.identifier,
      biNumber: input.biNumber,
    };
  }
  const result = await activateAccount(tenantSlug(), input);
  if (!result.ok) {
    if (result.guess) await recordFailure(keys);
    return { error: result.error, identifier: input.identifier, biNumber: input.biNumber };
  }
  await createSession(result.userId, result.tenantId);
  redirect("/estudante");
}
