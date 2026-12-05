"use server";

import { requirePermission } from "@/lib/auth";
import { deleteDocumentType, DocumentTypeError, moveDocumentType, saveDocumentType, setDocumentTypeRequestable } from "@/lib/dal/document-types";
import type { FormState } from "@/lib/form-state";
import { revalidatePortals } from "@/lib/revalidate";

const str = (form: FormData, k: string) => String(form.get(k) ?? "");

/** Where a kind's name, price and time show: the student's request form, the Secretaria's queue, the administrator's list. */
const refresh = () => revalidatePortals(["estudante", "academico", "admin"]);

async function run(fn: () => Promise<unknown>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof DocumentTypeError) return { error: e.message, fieldErrors: e.fieldErrors, at: Date.now() };
    throw e;
  }
  refresh();
  return { ok, at: Date.now() };
}

const input = (form: FormData) => ({
  label: str(form, "label"),
  hint: str(form, "hint"),
  days: str(form, "days"),
  fee: str(form, "fee"),
  model: str(form, "model"),
  body: str(form, "body"),
});

export async function createDocumentTypeAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  return run(() => saveDocumentType(viewer, input(form)), "Documento criado. Os estudantes já o podem pedir.");
}

export async function updateDocumentTypeAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  let changed: string[] = [];
  const result = await run(async () => {
    changed = (await saveDocumentType(viewer, { ...input(form), id })).changed;
  }, "Alterações guardadas. Valem para os pedidos e os documentos emitidos a partir de agora.");
  return result.ok && changed.length === 0 ? { ok: "Nada a alterar.", at: Date.now() } : result;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function setDocumentTypeRequestableAction(id: string, requestable: boolean, _: FormState): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  return run(
    () => setDocumentTypeRequestable(viewer, id, requestable),
    requestable ? "Os estudantes voltam a poder pedi-lo." : "Retirado: os estudantes já não o pedem. Os pedidos em curso continuam.",
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function deleteDocumentTypeAction(id: string, _: FormState): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  return run(() => deleteDocumentType(viewer, id), "Apagado.");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function moveDocumentTypeAction(id: string, direction: "up" | "down", _: FormState): Promise<FormState> {
  const viewer = await requirePermission("admin.definicoes");
  return run(() => moveDocumentType(viewer, id, direction), "Ordem alterada.");
}
