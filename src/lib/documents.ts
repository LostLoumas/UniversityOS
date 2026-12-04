import { addDays, isoWeekday } from "./attendance";
import type { GradeResult } from "./grading";
import { todayInLuanda } from "./locale";

/**
 * Academic documents the Secretaria issues: the one list of kinds, and the
 * rules every screen shares. Pure, no database.
 *
 *   solicitado ──▶ em_processamento ──▶ disponivel ──▶ levantado
 *        │               │                  (verification code,
 *        └───────────────┴──▶ recusado       content frozen)
 */

export const DOCUMENT_KINDS = {
  declaracao_matricula: {
    label: "Declaração de matrícula",
    hint: "Confirma que está matriculado neste ano lectivo, no seu curso e ano.",
    days: 3,
    requestable: true,
  },
  declaracao_frequencia: {
    label: "Declaração de frequência",
    hint: "Confirma que frequenta as aulas do ano lectivo em curso, na sua turma.",
    days: 3,
    requestable: true,
  },
  certificado_notas: {
    label: "Certificado de notas",
    hint: "As disciplinas concluídas, com a nota final de cada uma e a média.",
    days: 10,
    requestable: true,
  },
  // Kept for requests from before this list; the uncertified histórico is always available in the portal.
  historico: {
    label: "Histórico académico",
    hint: "Todas as disciplinas com pauta publicada.",
    days: 10,
    requestable: false,
  },
} as const;

export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export const DOCUMENT_KIND_KEYS = Object.keys(DOCUMENT_KINDS) as DocumentKind[];
export const REQUESTABLE_KINDS = DOCUMENT_KIND_KEYS.filter((k) => DOCUMENT_KINDS[k].requestable);

export type DocumentStatus = "solicitado" | "em_processamento" | "disponivel" | "levantado" | "recusado";

export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = {
  solicitado: "Pedido recebido",
  em_processamento: "Em preparação",
  disponivel: "Pronto a levantar",
  levantado: "Levantado",
  recusado: "Recusado",
};

/** Requests the Secretaria still has to act on. */
export const OPEN_STATUSES: readonly DocumentStatus[] = ["solicitado", "em_processamento"];

/** What a Secretaria action does, and from which states. */
export const DOCUMENT_TRANSITIONS = {
  iniciar: { from: ["solicitado"], to: "em_processamento" },
  emitir: { from: ["solicitado", "em_processamento"], to: "disponivel" },
  levantar: { from: ["disponivel"], to: "levantado" },
  recusar: { from: ["solicitado", "em_processamento"], to: "recusado" },
} as const satisfies Record<string, { from: readonly DocumentStatus[]; to: DocumentStatus }>;

export type DocumentAction = keyof typeof DOCUMENT_TRANSITIONS;

export function canTransition(status: DocumentStatus, action: DocumentAction) {
  return (DOCUMENT_TRANSITIONS[action].from as readonly DocumentStatus[]).includes(status);
}

/** A purpose typed by the student: trimmed, single spaces, at most 200 characters; empty → null. */
export function cleanPurpose(input: string | null | undefined): string | null {
  const t = (input ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  return t || null;
}

/** What an issued document says, frozen at issue. */
export type DocumentContent = {
  institution: { name: string; shortName: string; nif: string | null; address: string | null; municipality: string | null; province: string | null };
  student: {
    fullName: string;
    studentNumber: string;
    biNumber: string | null;
    course: string;
    degree: string;
    faculty: string;
    yearOfStudy: number;
    classCode: string | null;
    regime: string;
  };
  academicYear: string | null;
  purpose: string | null;
  /** Certificado de notas and histórico: the disciplines concluded (passed), oldest first. */
  grades?: {
    code: string;
    discipline: string;
    credits: number;
    yearOfStudy: number;
    semester: string;
    academicYear: string;
    final: number | null;
    result: GradeResult;
  }[];
  /** Simple average of the final grades listed, or null without any. */
  average?: number | null;
  credits?: number;
  /** Who issued it, as printed under the signature line. */
  issuedBy: string;
};

/** The pt-AO ordinal for a year of study: 1 → "1.º". */
export const ordinal = (n: number) => `${n}.º`;

/** Average of the final grades, rounded to two decimals; null if there are none. */
export function averageOf(finals: readonly (number | null)[]) {
  const xs = finals.filter((x): x is number => x !== null);
  return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null;
}

/** Working days (Monday to Friday) from the day after `from` to `to`, both "YYYY-MM-DD". Public holidays are not known here. */
export function workingDaysBetween(from: string, to: string) {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isoWeekday(d) <= 5) n++;
  return n;
}

/** Whether an open request has waited longer than its kind's indicative time. */
export function pastDue(kind: DocumentKind, requestedAt: Date, now = new Date()) {
  return workingDaysBetween(todayInLuanda(requestedAt), todayInLuanda(now)) > DOCUMENT_KINDS[kind].days;
}
