"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requirePermission, requireRole } from "@/lib/auth";
import {
  AttendanceError,
  createLesson,
  discardDraftLesson,
  addJustificationFiles,
  removeJustificationFile,
  requestJustification,
  reviewJustification,
  saveRollCall,
  updateDraftLesson,
} from "@/lib/dal/attendance";
import { grantExamAdmission, revokeExamAdmission } from "@/lib/dal/exam-admissions";
import type { FormState } from "@/lib/form-state";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

/** Every page that shows attendance. */
function refresh() {
  revalidatePath("/docente", "layout");
  revalidatePath("/academico", "layout");
  revalidatePath("/estudante", "layout");
}

const fail = (e: unknown): FormState => {
  if (e instanceof AttendanceError) return { error: e.message, at: Date.now() };
  throw e;
};

/** The docente opens a lesson's roll call and lands on it. */
export async function createLessonAction(offeringId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("lecturer");
  let id: string;
  try {
    id = await createLesson(viewer, offeringId, {
      date: str(form, "date"),
      startsAt: str(form, "startsAt"),
      endsAt: str(form, "endsAt"),
      kind: str(form, "kind"),
      topic: str(form, "topic"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/docente", "layout");
  redirect(`/docente/presencas/aulas/${id}`);
}

export async function updateDraftLessonAction(sessionId: string, version: number, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("lecturer");
  try {
    await updateDraftLesson(viewer, sessionId, version, {
      date: str(form, "date"),
      startsAt: str(form, "startsAt"),
      endsAt: str(form, "endsAt"),
      kind: str(form, "kind"),
      topic: str(form, "topic"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/docente", "layout");
  return { ok: "Dados da aula guardados.", at: Date.now() };
}

/** Bound to the lesson; the form sends nothing else. */
export async function discardDraftLessonAction(sessionId: string): Promise<FormState> {
  const viewer = await requireRole("lecturer");
  let offeringId: string;
  try {
    offeringId = await discardDraftLesson(viewer, sessionId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/docente", "layout");
  redirect(`/docente/presencas/${offeringId}`);
}

const RollCall = z.object({
  version: z.number().int().positive(),
  marks: z
    .array(
      z.object({
        studentId: z.uuid(),
        status: z.enum(["presente", "falta", "atraso", "justificada"]).nullable(),
        note: z.string().max(200).optional(),
      }),
    )
    .max(1000),
  topic: z.string().max(500).optional(),
  reason: z.string().max(500).optional(),
  submit: z.boolean().optional(),
});

export type RollCallResult = { ok?: string; error?: string; version?: number };

/**
 * Save the roll call (drafts and corrections). Open to the docente and to the
 * Secretaria; the data layer decides what each may change.
 */
export async function saveRollCallAction(sessionId: string, input: unknown): Promise<RollCallResult> {
  const viewer = await requireRole("lecturer", "academic_admin", "institution_admin", "finance");
  const parsed = RollCall.safeParse(input);
  if (!parsed.success) return { error: "Verifique as marcações." };
  try {
    const r = await saveRollCall(viewer, sessionId, parsed.data);
    refresh();
    return {
      version: r.version,
      ok: r.submitted
        ? "Presenças submetidas. Os estudantes já as vêem no portal."
        : r.corrected
          ? `${r.corrected === 1 ? "1 presença corrigida" : `${r.corrected} presenças corrigidas`}. Fica no histórico da aula.`
          : "Guardado.",
    };
  } catch (e) {
    if (e instanceof AttendanceError) return { error: e.message };
    throw e;
  }
}

export async function requestJustificationAction(recordId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("student");
  try {
    await requestJustification(viewer, recordId, str(form, "reason"), files(form));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: "Pedido enviado à Secretaria. Será avisado da decisão.", at: Date.now() };
}

/** The documents chosen in the form's file input. */
const files = (form: FormData) => form.getAll("documentos").filter((f): f is File => f instanceof File);

/** The student adds documents to a request the Secretaria hasn't decided yet. */
export async function addJustificationFilesAction(justificationId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("student");
  let added: number;
  try {
    added = await addJustificationFiles(viewer, justificationId, files(form));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: added === 1 ? "Documento juntado ao pedido." : `${added} documentos juntados ao pedido.`, at: Date.now() };
}

/** The student takes a document back from a request the Secretaria hasn't decided yet. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function removeJustificationFileAction(fileId: string, _: FormState): Promise<FormState> {
  const viewer = await requireRole("student");
  try {
    await removeJustificationFile(viewer, fileId);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: "Documento retirado.", at: Date.now() };
}

export async function reviewJustificationAction(justificationId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("presencas.gerir");
  const decision = str(form, "decision");
  if (decision !== "aceite" && decision !== "recusada") return { error: "Escolha aceitar ou recusar.", at: Date.now() };
  try {
    await reviewJustification(viewer, justificationId, decision, str(form, "note"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  // The request leaves the list it was in: say so at the top of the page.
  redirect(`/academico/presencas/justificacoes?decidido=${decision}`);
}

/** The Secretaria admits a student to a disciplina's exam despite the absences. */
export async function grantExamAdmissionAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("presencas.gerir");
  const [offeringId = "", studentId = ""] = str(form, "candidate").split(":");
  try {
    await grantExamAdmission(viewer, offeringId, studentId, str(form, "reason"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/academico/presencas/admissoes?feito=admitido");
}

/** The Secretaria takes an admission back. */
export async function revokeExamAdmissionAction(admissionId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("presencas.gerir");
  try {
    await revokeExamAdmission(viewer, admissionId, str(form, "reason"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/academico/presencas/admissoes?feito=revogado");
}
