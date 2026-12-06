"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission, requireRole } from "@/lib/auth";
import { addBreak, addNationalHolidays, CalendarError, cancelLesson, removeBreak, restoreLesson } from "@/lib/dal/calendar";
import type { FormState } from "@/lib/form-state";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

const fail = (e: unknown): FormState => {
  if (e instanceof CalendarError) return { error: e.message, fieldErrors: e.fieldErrors, at: Date.now() };
  throw e;
};

const CALENDAR = "/academico/horarios/calendario";

function done(back: string, what: string): never {
  revalidatePath("/academico", "layout");
  revalidatePath("/estudante", "layout");
  revalidatePath("/docente", "layout");
  redirect(`${back}${back.includes("?") ? "&" : "?"}feito=${what}`);
}

/** The page to return to: the Secretaria's calendar, the docente's timetable or one of their disciplinas' attendance. */
function safeBack(back: string) {
  if (!/^\/(academico\/horarios\/calendario|docente\/horario|docente\/presencas\/[0-9a-f-]{36})$/.test(back)) return CALENDAR;
  return back;
}

export async function addBreakAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await addBreak(viewer, {
      startsOn: str(form, "startsOn"),
      endsOn: str(form, "endsOn"),
      label: str(form, "label"),
      kind: str(form, "kind"),
      facultyId: str(form, "facultyId"),
    });
  } catch (e) {
    return fail(e);
  }
  done(CALENDAR, "dia-marcado");
}

/** The national holidays ticked on the calendar page, for one academic year. */
export async function addHolidaysAction(yearId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  let added: number;
  try {
    ({ added } = await addNationalHolidays(
      viewer,
      yearId,
      form.getAll("date").map((d) => String(d)),
    ));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/academico", "layout");
  revalidatePath("/estudante", "layout");
  revalidatePath("/docente", "layout");
  redirect(`${CALENDAR}?ano=${yearId}&feito=feriados&n=${added}`);
}

export async function removeBreakAction(breakId: string): Promise<FormState> {
  const viewer = await requirePermission("horarios.gerir");
  try {
    await removeBreak(viewer, breakId);
  } catch (e) {
    return fail(e);
  }
  done(CALENDAR, "dia-retirado");
}

/** The docente (their own lessons) or the Secretaria; `back` says which page to return to. */
export async function cancelLessonAction(back: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole();
  try {
    await cancelLesson(viewer, {
      slotId: str(form, "slotId"),
      date: str(form, "date"),
      reason: str(form, "reason"),
    });
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), "aula-cancelada");
}

export async function restoreLessonAction(cancellationId: string, back: string): Promise<FormState> {
  const viewer = await requireRole();
  try {
    await restoreLesson(viewer, cancellationId);
  } catch (e) {
    return fail(e);
  }
  done(safeBack(back), "aula-reposta");
}
