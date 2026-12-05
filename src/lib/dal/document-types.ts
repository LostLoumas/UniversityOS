import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import {
  codeFor,
  DOCUMENT_MODELS,
  MAX_DOCUMENT_TYPES,
  OPEN_STATUSES,
  parseDocumentType,
  type DocumentType,
  type DocumentTypeInput,
} from "@/lib/documents";
import { formatKz, fold } from "@/lib/locale";
import { can } from "@/lib/permissions";

/**
 * The kinds of document a university issues (`document_types`), kept by the
 * administrator (`admin.definicoes`): add one, change its name, explanation,
 * time and emolumento, retire it from the student's list or bring it back,
 * and delete one nobody ever asked for. Its model can't change once asked
 * for: a reprint must say what the first one said. Every change is logged.
 */

export class DocumentTypeError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertAdmin(viewer: Viewer) {
  if (!can(viewer, "admin.definicoes")) throw new DocumentTypeError("Sem permissão para alterar os documentos da universidade.");
}

const columns = {
  id: s.documentTypes.id,
  code: s.documentTypes.code,
  label: s.documentTypes.label,
  hint: s.documentTypes.hint,
  days: s.documentTypes.days,
  feeCents: s.documentTypes.feeCents,
  model: s.documentTypes.model,
  body: s.documentTypes.body,
  requestable: s.documentTypes.requestable,
};

/** The university's kinds, in the administrator's order: all of them, or only those students may ask for. */
export async function documentTypesOf(db: Pick<DB, "select">, tenantId: string, only: "requestable" | "all" = "all") {
  return await db
    .select(columns)
    .from(s.documentTypes)
    .where(and(eq(s.documentTypes.tenantId, tenantId), only === "requestable" ? eq(s.documentTypes.requestable, true) : undefined))
    .orderBy(asc(s.documentTypes.position), asc(s.documentTypes.createdAt));
}

/** One kind by the code requests carry, or undefined. */
export async function documentTypeByCode(db: Pick<DB, "select">, tenantId: string, code: string): Promise<(DocumentType & { id: string }) | undefined> {
  const [row] = await db
    .select(columns)
    .from(s.documentTypes)
    .where(and(eq(s.documentTypes.tenantId, tenantId), eq(s.documentTypes.code, code)));
  return row;
}

/** Every kind with how many times it was asked for and how many requests are still open, for the administrator. */
export async function listDocumentTypes(viewer: Viewer) {
  assertAdmin(viewer);
  const db = await getDb();
  const types = await documentTypesOf(db, viewer.tenantId);
  const counts = await db
    .select({
      kind: s.academicDocuments.kind,
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${s.academicDocuments.status} in (${sql.join(
        OPEN_STATUSES.map((st) => sql`${st}`),
        sql`, `,
      )}))::int`,
    })
    .from(s.academicDocuments)
    .where(eq(s.academicDocuments.tenantId, viewer.tenantId))
    .groupBy(s.academicDocuments.kind);
  const by = new Map(counts.map((c) => [c.kind, c]));
  return types.map((t) => ({ ...t, requests: by.get(t.code)?.total ?? 0, open: by.get(t.code)?.open ?? 0 }));
}

async function loadType(db: DB, viewer: Viewer, id: string) {
  if (!UUID.test(id)) throw new DocumentTypeError("Documento não encontrado.");
  const [row] = await db
    .select({ ...columns, position: s.documentTypes.position })
    .from(s.documentTypes)
    .where(and(eq(s.documentTypes.id, id), eq(s.documentTypes.tenantId, viewer.tenantId)));
  if (!row) throw new DocumentTypeError("Documento não encontrado.");
  return row;
}

async function timesAskedFor(db: Pick<DB, "select">, tenantId: string, code: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.academicDocuments)
    .where(and(eq(s.academicDocuments.tenantId, tenantId), eq(s.academicDocuments.kind, code)));
  return n;
}

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

const sameLabel = new DocumentTypeError("Corrija os campos assinalados.", { label: "Já há um documento com este nome." });

/**
 * Add a kind (no `id`) or change one. A new kind goes to the end of the list,
 * open to requests. Returns what changed, empty when nothing did.
 */
export async function saveDocumentType(viewer: Viewer, input: DocumentTypeInput & { id?: string }) {
  assertAdmin(viewer);
  const parsed = parseDocumentType(input);
  if ("errors" in parsed) throw new DocumentTypeError("Corrija os campos assinalados.", parsed.errors);
  const v = parsed.value;
  const db = await getDb();
  const all = await db
    .select({ id: s.documentTypes.id, code: s.documentTypes.code, label: s.documentTypes.label, position: s.documentTypes.position })
    .from(s.documentTypes)
    .where(eq(s.documentTypes.tenantId, viewer.tenantId));
  if (all.some((t) => t.id !== input.id && fold(t.label) === fold(v.label))) throw sameLabel;

  if (!input.id) {
    if (all.length >= MAX_DOCUMENT_TYPES) {
      throw new DocumentTypeError(`A universidade já tem ${MAX_DOCUMENT_TYPES} documentos. Apague um que nunca foi pedido antes de criar outro.`);
    }
    const code = codeFor(
      v.label,
      all.map((t) => t.code),
    );
    try {
      const [created] = await db
        .insert(s.documentTypes)
        .values({
          tenantId: viewer.tenantId,
          code,
          ...v,
          position: Math.max(0, ...all.map((t) => t.position)) + 1,
          updatedBy: viewer.userId,
          updatedAt: new Date(),
        })
        .returning({ id: s.documentTypes.id });
      await recordAudit({
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "documento.tipo_criado",
        entityType: "tipo_documento",
        entityId: created.id,
        summary: `Criou o documento ${v.label} (${DOCUMENT_MODELS[v.model].label.toLowerCase()}, ${v.feeCents ? formatKz(v.feeCents) : "sem custo"}, ${v.days} dias úteis)`,
        metadata: { code, model: v.model, feeCents: v.feeCents, days: v.days },
      });
      return { id: created.id, changed: ["criado"] };
    } catch (e) {
      if (isUniqueViolation(e)) throw sameLabel;
      throw e;
    }
  }

  const before = await loadType(db, viewer, input.id);
  if (v.model !== before.model && (await timesAskedFor(db, viewer.tenantId, before.code)) > 0) {
    throw new DocumentTypeError("Corrija os campos assinalados.", {
      model: "Este documento já foi pedido: o que diz não muda. Crie outro documento e retire este.",
    });
  }
  const FIELDS = { label: "nome", hint: "explicação", days: "prazo", feeCents: "emolumento", model: "modelo", body: "texto" } as const;
  const changed = (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).filter((k) => (before[k] ?? null) !== (v[k] ?? null));
  if (!changed.length) return { id: before.id, changed: [] };
  try {
    await db
      .update(s.documentTypes)
      .set({ ...v, updatedBy: viewer.userId, updatedAt: new Date() })
      .where(and(eq(s.documentTypes.id, before.id), eq(s.documentTypes.tenantId, viewer.tenantId)));
  } catch (e) {
    if (isUniqueViolation(e)) throw sameLabel;
    throw e;
  }
  const fee = changed.includes("feeCents") ? ` (emolumento de ${before.feeCents ? formatKz(before.feeCents) : "sem custo"} para ${v.feeCents ? formatKz(v.feeCents) : "sem custo"})` : "";
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "documento.tipo_alterado",
    entityType: "tipo_documento",
    entityId: before.id,
    summary: `Alterou o documento ${v.label}: ${changed.map((k) => FIELDS[k]).join(", ")}${fee}`,
    metadata: { changed, before: Object.fromEntries(changed.map((k) => [k, before[k]])) },
  });
  return { id: before.id, changed };
}

/** Take a kind off the student's list (open requests still go ahead), or put it back. */
export async function setDocumentTypeRequestable(viewer: Viewer, id: string, requestable: boolean) {
  assertAdmin(viewer);
  const db = await getDb();
  const t = await loadType(db, viewer, id);
  if (t.requestable === requestable) return;
  await db
    .update(s.documentTypes)
    .set({ requestable, updatedBy: viewer.userId, updatedAt: new Date() })
    .where(and(eq(s.documentTypes.id, t.id), eq(s.documentTypes.tenantId, viewer.tenantId)));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: requestable ? "documento.tipo_reposto" : "documento.tipo_retirado",
    entityType: "tipo_documento",
    entityId: t.id,
    summary: requestable ? `Voltou a aceitar pedidos de ${t.label}` : `Deixou de aceitar pedidos de ${t.label}`,
  });
}

/** Delete a kind nobody ever asked for; one that was asked for can only be retired. */
export async function deleteDocumentType(viewer: Viewer, id: string) {
  assertAdmin(viewer);
  const db = await getDb();
  const t = await loadType(db, viewer, id);
  if ((await timesAskedFor(db, viewer.tenantId, t.code)) > 0) {
    throw new DocumentTypeError("Este documento já foi pedido e fica no registo dos estudantes: retire-o da lista em vez de o apagar.");
  }
  await db.delete(s.documentTypes).where(and(eq(s.documentTypes.id, t.id), eq(s.documentTypes.tenantId, viewer.tenantId)));
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "documento.tipo_apagado",
    entityType: "tipo_documento",
    entityId: t.id,
    summary: `Apagou o documento ${t.label}, que nunca foi pedido`,
  });
}

/** Move a kind one place up or down the list the student sees. */
export async function moveDocumentType(viewer: Viewer, id: string, direction: "up" | "down") {
  assertAdmin(viewer);
  const db = await getDb();
  const t = await loadType(db, viewer, id);
  const order = (await documentTypesOf(db, viewer.tenantId)).map((x) => x.id);
  const at = order.indexOf(t.id);
  const to = direction === "up" ? at - 1 : at + 1;
  if (to < 0 || to >= order.length) return;
  [order[at], order[to]] = [order[to], order[at]];
  await db.transaction(async (tx) => {
    for (const [i, typeId] of order.entries()) {
      await tx
        .update(s.documentTypes)
        .set({ position: i + 1 })
        .where(and(eq(s.documentTypes.id, typeId), eq(s.documentTypes.tenantId, viewer.tenantId)));
    }
  });
}
