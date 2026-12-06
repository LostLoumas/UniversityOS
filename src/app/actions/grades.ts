"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/form-state";
import { z } from "zod";
import { requirePermission, requireRole } from "@/lib/auth";
import { admissionsFromForm } from "@/lib/especial";
import {
  admitToEspecial,
  openResitSheet,
  removeFromEspecial,
  publishSheet,
  returnSheet,
  saveGrades,
  submitSheet,
  validateSheet,
  WorkflowError,
} from "@/lib/dal/grade-workflow";
import { TimetableError } from "@/lib/dal/timetable";
import { readmitToRecurso, RecursoFeeError, waiveResitFee, withdrawForStudent, withdrawFromResit } from "@/lib/dal/recurso-fees";

export type ActionResult = { ok?: string; error?: string };

const grade = z
  .union([z.number(), z.null()])
  .refine((v) => v === null || Number.isFinite(v), "Nota inválida");

const Entries = z.array(
  z.object({
    studentId: z.uuid(),
    continuous: grade,
    exam: grade,
    examAbsent: z.boolean(),
  }),
);

async function run(fn: () => Promise<void>, ok: string, paths: string[]): Promise<ActionResult> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof WorkflowError) return { error: e.message };
    throw e;
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok };
}

export async function saveGradesAction(sheetId: string, entries: unknown, reason: string): Promise<ActionResult> {
  const viewer = await requireRole("lecturer");
  const parsed = Entries.safeParse(entries);
  if (!parsed.success) return { error: "Verifique as notas introduzidas." };
  return run(() => saveGrades(viewer, sheetId, parsed.data, reason), "Notas guardadas.", ["/docente"]);
}

export async function submitSheetAction(sheetId: string): Promise<ActionResult> {
  const viewer = await requireRole("lecturer");
  return run(() => submitSheet(viewer, sheetId), "Pauta submetida para validação.", ["/docente", "/academico"]);
}

export async function validateSheetAction(sheetId: string): Promise<ActionResult> {
  const viewer = await requirePermission("pautas.validar");
  return run(() => validateSheet(viewer, sheetId), "Pauta validada.", ["/academico"]);
}

export async function returnSheetAction(sheetId: string, reason: string): Promise<ActionResult> {
  const viewer = await requirePermission("pautas.validar");
  return run(() => returnSheet(viewer, sheetId, reason), "Pauta devolvida ao docente.", ["/academico", "/docente"]);
}

export async function publishSheetAction(sheetId: string): Promise<ActionResult> {
  const viewer = await requirePermission("pautas.publicar");
  return run(
    () => publishSheet(viewer, sheetId),
    "Pauta publicada. Os estudantes foram notificados.",
    ["/academico", "/estudante"],
  );
}

/** Open the recurso or época especial pauta of a published época normal pauta, then go to it. */
export async function openResitAction(sheetId: string, epoch: "recurso" | "especial", _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  // The exam, when its date is typed (it can also be set later in Horários).
  const field = (k: string) => String(form.get(k) ?? "").trim();
  const exam = field("date")
    ? { date: field("date"), time: field("time"), duration: field("duration"), roomId: field("roomId"), invigilators: form.getAll("invigilators").map(String) }
    : null;
  let id: string;
  try {
    id = await openResitSheet(viewer, sheetId, epoch, admissionsFromForm(form), exam);
  } catch (e) {
    if (e instanceof WorkflowError) return { error: e.message, at: Date.now() };
    if (e instanceof TimetableError) return { error: e.fieldErrors ? undefined : e.message, fieldErrors: e.fieldErrors, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico", "layout");
  revalidatePath("/docente", "layout");
  if (exam) revalidatePath("/estudante", "layout");
  redirect(`/academico/pautas/${id}`);
}

/** Admit one more student to an época especial pauta still being entered, with the reason. */
export async function admitToEspecialAction(sheetId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  let name: string;
  try {
    ({ name } = await admitToEspecial(viewer, sheetId, {
      studentId: String(form.get("estudante") ?? ""),
      reason: String(form.get("motivo") ?? ""),
      note: String(form.get("nota") ?? ""),
    }));
  } catch (e) {
    if (e instanceof WorkflowError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico", "layout");
  revalidatePath("/docente", "layout");
  revalidatePath("/estudante", "layout");
  return { ok: `${name} foi admitido(a) à época especial. O estudante e o docente foram avisados.`, at: Date.now() };
}

/** Take a student off an época especial pauta still being entered, with the reason. */
export async function removeFromEspecialAction(sheetId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  let name: string;
  try {
    ({ name } = await removeFromEspecial(viewer, sheetId, String(form.get("estudante") ?? ""), String(form.get("motivo") ?? "")));
  } catch (e) {
    if (e instanceof WorkflowError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico", "layout");
  revalidatePath("/docente", "layout");
  revalidatePath("/estudante", "layout");
  return { ok: `${name} foi retirado(a) da pauta. O estudante e o docente foram avisados.`, at: Date.now() };
}

/** The student withdraws from a recurso or época especial they were charged for; an unpaid fee is cancelled. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function withdrawFromResitAction(sheetId: string, _: FormState): Promise<FormState> {
  const viewer = await requireRole("student");
  let done: Awaited<ReturnType<typeof withdrawFromResit>>;
  try {
    done = await withdrawFromResit(viewer, sheetId);
  } catch (e) {
    if (e instanceof RecursoFeeError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidateResits();
  const fee = done.fee === "anulada" ? " A taxa foi anulada." : done.fee === "paga" ? " A taxa já paga não é devolvida." : "";
  return { ok: `Desistiu do exame de ${done.discipline}.${fee}`, at: Date.now() };
}

/** The Secretaria records a student's withdrawal from a recurso, with the reason. */
export async function withdrawForStudentAction(sheetId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  let done: Awaited<ReturnType<typeof withdrawForStudent>>;
  try {
    done = await withdrawForStudent(viewer, sheetId, String(form.get("estudante") ?? ""), String(form.get("motivo") ?? ""));
  } catch (e) {
    if (e instanceof RecursoFeeError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidateResits();
  const fee = done.fee === "anulada" ? " A taxa foi anulada." : done.fee === "paga" ? " A taxa já paga não é devolvida." : "";
  return { ok: `Desistência de ${done.name} registada.${fee} O estudante e o docente foram avisados.`, at: Date.now() };
}

/** The Secretaria waives one student's unpaid fee on a resit pauta, with the reason. */
export async function waiveResitFeeAction(sheetId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  let done: Awaited<ReturnType<typeof waiveResitFee>>;
  try {
    done = await waiveResitFee(viewer, sheetId, String(form.get("estudante") ?? ""), String(form.get("motivo") ?? ""));
  } catch (e) {
    if (e instanceof RecursoFeeError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidateResits();
  return { ok: `${done.name} ficou isento(a) da taxa ${done.reference}. O estudante foi avisado.`, at: Date.now() };
}

/** The Secretaria admits a withdrawn student to the recurso again. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound ids first, then the unused previous state
export async function readmitToRecursoAction(sheetId: string, studentId: string, _: FormState): Promise<FormState> {
  const viewer = await requirePermission("pautas.validar");
  let done: Awaited<ReturnType<typeof readmitToRecurso>>;
  try {
    done = await readmitToRecurso(viewer, sheetId, studentId);
  } catch (e) {
    if (e instanceof RecursoFeeError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidateResits();
  return { ok: `${done.name} voltou à pauta.`, at: Date.now() };
}

function revalidateResits() {
  for (const p of ["/estudante", "/docente", "/academico", "/tesouraria"]) revalidatePath(p, "layout");
}
