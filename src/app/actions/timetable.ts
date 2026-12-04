"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission, requireRole } from "@/lib/auth";
import {
  addUnavailability,
  deleteExam,
  deleteRoom,
  deleteSlot,
  removeUnavailability,
  saveExam,
  saveRoom,
  saveSlot,
  setRoomActive,
  TimetableError,
} from "@/lib/dal/timetable";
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

/** `back` is the page to return to: /academico/horarios?semestre=…&turma=…, its rooms or docentes pages, or /docente/horario. */
function safeBack(back: string) {
  if (!back.startsWith("/academico/horarios") && !back.startsWith("/docente/horario")) return "/academico/horarios";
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
      roomId: str(form, "roomId"),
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
  let staffing: Awaited<ReturnType<typeof saveExam>>;
  try {
    staffing = await saveExam(viewer, examId, str(form, "offeringId"), {
      kind: str(form, "kind"),
      epoch: str(form, "epoch"),
      date: str(form, "date"),
      time: str(form, "time"),
      duration: str(form, "duration"),
      roomId: str(form, "roomId"),
    }, form.getAll("invigilators").map(String));
  } catch (e) {
    return fail(e);
  }
  // Fewer people watching than its students need: said in the banner, and flagged on the test.
  const short = staffing.needed > staffing.watching ? "-faltam-vigilantes" : "";
  done(safeBack(back), `${examId ? "prova-alterada" : "prova-marcada"}${short}`);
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

/* ───────────── Rooms ───────────── */

const ROOMS = "/academico/horarios/salas";

export async function saveRoomAction(roomId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await saveRoom(viewer, roomId, {
      name: str(form, "name"),
      capacity: str(form, "capacity"),
      kind: str(form, "kind"),
      building: str(form, "building"),
      facultyId: str(form, "facultyId"),
      equipment: form.getAll("equipment").map(String),
    });
  } catch (e) {
    return fail(e);
  }
  done(ROOMS, roomId ? "sala-alterada" : "sala-criada");
}

export async function setRoomActiveAction(roomId: string, active: boolean): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await setRoomActive(viewer, roomId, active);
  } catch (e) {
    return fail(e);
  }
  done(ROOMS, active ? "sala-reactivada" : "sala-retirada");
}

export async function deleteRoomAction(roomId: string): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await deleteRoom(viewer, roomId);
  } catch (e) {
    return fail(e);
  }
  done(ROOMS, "sala-apagada");
}

/* ───────────── Docentes' availability ───────────── */

const periodInput = (form: FormData) => ({
  weekday: str(form, "weekday"),
  startsAt: str(form, "startsAt"),
  endsAt: str(form, "endsAt"),
  note: str(form, "note"),
  // "dia" in the Quando select means a single date, given in onDate.
  semesterId: str(form, "semesterId") === "dia" ? "" : str(form, "semesterId"),
  onDate: str(form, "semesterId") === "dia" ? str(form, "onDate") || "-" : "",
});

/** The Secretaria, for any docente in its âmbito. */
export async function addUnavailabilityAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await addUnavailability(viewer, str(form, "lecturerId"), periodInput(form));
  } catch (e) {
    return fail(e);
  }
  done("/academico/horarios/docentes", "indisponibilidade-marcada");
}

/** A docente, about themself. */
export async function addMyUnavailabilityAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("lecturer");
  try {
    await addUnavailability(viewer, null, periodInput(form));
  } catch (e) {
    return fail(e);
  }
  done("/docente/horario", "indisponibilidade-marcada");
}

/** Either; `back` says which page to return to. */
export async function removeUnavailabilityAction(periodId: string, back: string): Promise<FormState> {
  const viewer = await requireRole();
  try {
    await removeUnavailability(viewer, periodId);
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), "indisponibilidade-removida");
}
