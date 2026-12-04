"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import {
  changeClassGroup,
  changeStudentStatus,
  renewEnrolment,
  StudentRecordError,
  updatePersonalData,
} from "@/lib/dal/student-records";
import type { FormState } from "@/lib/form-state";
import { STUDENT_COLUMNS, type Regime, type StudentRowInput, type StudentStatus } from "@/lib/registration";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

const fail = (e: unknown): FormState => {
  if (e instanceof StudentRecordError) {
    const fieldErrors = e.fieldErrors && Object.keys(e.fieldErrors).length ? (e.fieldErrors as Record<string, string>) : undefined;
    return { error: fieldErrors ? undefined : e.message, fieldErrors, at: Date.now() };
  }
  throw e;
};

function done(studentId: string, what: string): never {
  revalidatePath("/academico/estudantes");
  redirect(`/academico/estudantes/${studentId}?feito=${what}`);
}

export async function updatePersonalDataAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  const raw: StudentRowInput = {};
  for (const c of STUDENT_COLUMNS) {
    const v = form.get(c.key);
    if (typeof v === "string") raw[c.key] = v;
  }
  let changed: string[];
  try {
    changed = await updatePersonalData(viewer, studentId, raw);
  } catch (e) {
    return fail(e);
  }
  if (!changed.length) return { ok: "Nada mudou.", at: Date.now() };
  done(studentId, "dados-corrigidos");
}

export async function changeClassGroupAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  let result: Awaited<ReturnType<typeof changeClassGroup>>;
  try {
    result = await changeClassGroup(viewer, studentId, { classGroupId: str(form, "turma") || null, regime: str(form, "regime") as Regime });
  } catch (e) {
    return fail(e);
  }
  if (!result.changed) return { ok: "Nada mudou.", at: Date.now() };
  done(studentId, "turma-alterada");
}

export async function changeStatusAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  const to = str(form, "estado") as StudentStatus;
  try {
    await changeStudentStatus(viewer, studentId, to, str(form, "motivo"));
  } catch (e) {
    return fail(e);
  }
  done(studentId, `estado-${to}`);
}

export async function renewEnrolmentAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  try {
    await renewEnrolment(viewer, studentId, {
      yearOfStudy: Number(str(form, "ano")),
      classGroupId: str(form, "turma") || null,
      generateFees: form.get("facturas") === "on",
    });
  } catch (e) {
    return fail(e);
  }
  done(studentId, "matricula-renovada");
}
