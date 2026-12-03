"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { markNotificationsRead, requestDocument } from "@/lib/dal/student";

export async function markAllReadAction() {
  const viewer = await requireRole("student", "lecturer", "academic_admin", "institution_admin", "finance");
  await markNotificationsRead(viewer);
  refresh();
}

const DocumentKind = z.enum(["declaracao_matricula", "declaracao_frequencia", "certificado_notas", "historico"]);

export async function requestDocumentAction(form: FormData) {
  const viewer = await requireRole("student");
  const kind = DocumentKind.safeParse(form.get("kind"));
  if (!kind.success) return;
  await requestDocument(viewer, kind.data);
  refresh();
}
