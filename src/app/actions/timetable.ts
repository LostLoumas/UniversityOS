"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { deleteExam, deleteSlot, saveExam, saveSlot, TimetableError } from "@/lib/dal/timetable";
import type { FormState } from "@/lib/form-state";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

const fail = (e: unknown): FormState => {
  if (e instanceof TimetableError) return { error: e.message, fieldErrors: e.fieldErrors, at: Date.now() };
  throw e;
};

function done(back: string, what: string): never {
  revalidatePath("/academico", "layout");
  revalidatePath("/estudante", "layout");
  revalidatePath("/docente", "layout");
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}feito=${what}`);
}

/** `back` is the page to return to: /academico/horarios?semestre=…&turma=… */
function safeBack(back: string) {
  if (!back.startsWith("/academico/horarios")) return "/academico/horarios";
  const url = new URL(back, "http://x");
  url.searchParams.delete("feito");
  return `${url.pathname}${url.search}`;
}

export async function saveSlotAction(slotId: string | null, back: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await saveSlot(viewer, slotId, str(form, "offeringId"), {
      weekday: str(form, "weekday"),
      startsAt: str(form, "startsAt"),
      endsAt: str(form, "endsAt"),
      room: str(form, "room"),
      kind: str(form, "kind"),
    });
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), slotId ? "aula-alterada" : "aula-marcada");
}

export async function deleteSlotAction(slotId: string, back: string): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await deleteSlot(viewer, slotId);
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), "aula-removida");
}

export async function saveExamAction(examId: string | null, back: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await saveExam(viewer, examId, str(form, "offeringId"), {
      kind: str(form, "kind"),
      epoch: str(form, "epoch"),
      date: str(form, "date"),
      time: str(form, "time"),
      duration: str(form, "duration"),
      room: str(form, "room"),
    });
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), examId ? "prova-alterada" : "prova-marcada");
}

export async function deleteExamAction(examId: string, back: string): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await deleteExam(viewer, examId);
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), "prova-desmarcada");
}
