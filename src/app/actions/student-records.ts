"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import {
  changeClassGroup,
  changeStudentStatus,
  enrolInOwedDiscipline,
  leaveOwedDiscipline,
  renewEnrolment,
  StudentRecordError,
  updatePersonalData,
} from "@/lib/dal/student-records";
import { renewMany } from "@/lib/dal/renewal";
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

/** Put the student in a disciplina still owed, with another turma; clashes with the student's own timetable are said, not refused. */
export async function enrolOwedAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  let result: Awaited<ReturnType<typeof enrolInOwedDiscipline>>;
  try {
    result = await enrolInOwedDiscipline(viewer, studentId, str(form, "disciplina"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/academico/horarios");
  revalidatePath("/estudante", "layout");
  done(studentId, result.lessonClashes + result.examClashes > 0 ? "disciplina-inscrita-choques" : "disciplina-inscrita");
}

export async function leaveOwedAction(studentId: string, offeringId: string): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  try {
    await leaveOwedDiscipline(viewer, studentId, offeringId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/academico/horarios");
  revalidatePath("/estudante", "layout");
  done(studentId, "disciplina-retirada");
}

/**
 * Renew the students ticked on a turma's renewal page, each with the year and
 * turma chosen on its row. Those refused are listed by name; the rest are done.
 */
export async function renewBatchAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("estudantes.registar");
  const ids = form.getAll("estudante").map(String);
  let result: Awaited<ReturnType<typeof renewMany>>;
  try {
    result = await renewMany(
      viewer,
      ids.map((id) => ({ studentId: id, yearOfStudy: Number(str(form, `ano:${id}`)), classGroupId: str(form, `turma:${id}`) || null })),
      { generateFees: form.get("facturas") === "on" },
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/academico/estudantes", "layout");
  revalidatePath("/estudante", "layout");
  const { renewed, refused, academicYear } = result;
  const ok = renewed.length
    ? `${renewed.length === 1 ? "1 matrícula renovada" : `${renewed.length} matrículas renovadas`} para ${academicYear}. Os estudantes foram avisados.`
    : undefined;
  return {
    ok,
    error: refused.length ? `${refused.length === 1 ? "1 renovação recusada" : `${refused.length} renovações recusadas`}:` : undefined,
    fieldErrors: refused.length ? Object.fromEntries(refused.map((r) => [r.studentId, `${r.name}: ${r.reason}`])) : undefined,
    at: Date.now(),
  };
}
