"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/form-state";
import { z } from "zod";
import { requirePermission, requireRole } from "@/lib/auth";
import {
  openResitSheet,
  publishSheet,
  returnSheet,
  saveGrades,
  submitSheet,
  validateSheet,
  WorkflowError,
} from "@/lib/dal/grade-workflow";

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
  let id: string;
  try {
    id = await openResitSheet(viewer, sheetId, epoch, form.getAll("estudante").map(String));
  } catch (e) {
    if (e instanceof WorkflowError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico", "layout");
  revalidatePath("/docente", "layout");
  redirect(`/academico/pautas/${id}`);
}
