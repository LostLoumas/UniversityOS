import "server-only";
import { getDb, schema, type DB } from "@/db";

type Executor = Pick<DB, "insert">;

export type AuditEntry = {
  tenantId: string;
  actorUserId: string | null;
  action: string;
  summary: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Append to the activity log. Pass the transaction when the change it records
 * runs in one, so the entry is saved (or rolled back) with it.
 */
export async function recordAudit(entry: AuditEntry, executor?: Executor) {
  const db = executor ?? (await getDb());
  await db.insert(schema.auditLog).values(entry);
}

/** Labels for the activity screen, grouped for its filter. */
export const AUDIT_GROUPS = {
  acessos: { label: "Acessos", prefixes: ["auth."] },
  utilizadores: { label: "Utilizadores", prefixes: ["utilizador.", "acesso."] },
  estudantes: { label: "Estudantes", prefixes: ["estudante."] },
  pautas: { label: "Pautas", prefixes: ["pauta."] },
  presencas: { label: "Presenças", prefixes: ["presenca."] },
  documentos: { label: "Documentos", prefixes: ["documento."] },
  horarios: { label: "Horários e provas", prefixes: ["horario.", "prova.", "sala.", "indisponibilidade."] },
  estrutura: { label: "Estrutura", prefixes: ["estrutura."] },
  tesouraria: { label: "Tesouraria", prefixes: ["pagamento.", "factura."] },
  definicoes: { label: "Definições e regras", prefixes: ["definicoes.", "regulamento.", "propinas."] },
} as const;
export type AuditGroup = keyof typeof AUDIT_GROUPS;
