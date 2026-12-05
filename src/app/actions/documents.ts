"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission, requireRole } from "@/lib/auth";
import { actOnDocument, DocumentError, requestDocument } from "@/lib/dal/documents";
import { DOCUMENT_TRANSITIONS, type DocumentAction, type DocumentStatus } from "@/lib/documents";
import type { FormState } from "@/lib/form-state";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

function refresh() {
  revalidatePath("/estudante", "layout");
  revalidatePath("/academico", "layout");
  // An emolumento is a charge the Tesouraria collects.
  revalidatePath("/tesouraria", "layout");
}

const fail = (e: unknown): FormState => {
  if (e instanceof DocumentError) return { error: e.message, at: Date.now() };
  throw e;
};

/** The student asks for a document; the form gives way to the request in the list. */
export async function requestDocumentAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole("student");
  let charged = false;
  try {
    charged = (await requestDocument(viewer, str(form, "kind"), str(form, "purpose"))).feeCents > 0;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/estudante/documentos?pedido=${charged ? "pagar" : "1"}`);
}

const ACTIONS = Object.keys(DOCUMENT_TRANSITIONS) as DocumentAction[];
const STATUSES: DocumentStatus[] = ["solicitado", "em_processamento", "disponivel", "levantado", "recusado", "anulado"];

/** A Secretaria step on one request. `expected` is the state the page showed. */
export async function actOnDocumentAction(id: string, expected: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("documentos.emitir");
  const action = str(form, "action") as DocumentAction;
  if (!ACTIONS.includes(action) || !STATUSES.includes(expected as DocumentStatus)) return { error: "Escolha o que fazer com o pedido.", at: Date.now() };
  try {
    await actOnDocument(viewer, id, action, expected as DocumentStatus, str(form, "note"), { freeReplacement: form.get("freeReplacement") === "on" });
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/academico/documentos/${id}?feito=${action}`);
}
