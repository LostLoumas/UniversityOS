import { addDays, isoWeekday } from "./attendance";
import type { GradeResult } from "./grading";
import { parseKz } from "./finance";
import { fold, REGIME_LABEL, todayInLuanda } from "./locale";

/**
 * Academic documents the Secretaria issues: the models a kind can print, the
 * kinds every university starts with, and the rules every screen shares.
 * The kinds themselves are the university's, in `document_types`. Pure, no
 * database.
 *
 *   solicitado ──▶ em_processamento ──▶ disponivel ──▶ levantado
 *        │               │                  (verification code,  │
 *        └───────────────┴──▶ recusado       content frozen)     │
 *                                                 │               │
 *                                                 └──▶ anulado ◀──┘
 *                                       (the code then checks as annulled)
 */

/**
 * What a kind of document says when printed. The administrator picks one for
 * each kind (see `document_types`); the text of the first four is fixed here,
 * "texto" prints the administrator's own text with the student's data filled in.
 */
export const DOCUMENT_MODELS = {
  matricula: {
    label: "Declaração de matrícula",
    says: "Declara que o estudante está matriculado no seu ano, curso e regime, no ano lectivo em curso.",
  },
  frequencia: {
    label: "Declaração de frequência",
    says: "Declara que o estudante frequenta o seu ano, turma e regime, no ano lectivo em curso.",
  },
  notas: {
    label: "Certificado de notas",
    says: "Certifica as disciplinas concluídas, com a nota final de cada uma, os créditos e a média.",
  },
  historico: {
    label: "Histórico",
    says: "Certifica todas as disciplinas com pauta publicada, aprovadas ou não, com o resultado de cada uma.",
  },
  texto: {
    label: "Texto próprio",
    says: "Imprime o texto escrito no campo seguinte, com os dados do estudante no lugar dos campos entre chavetas.",
  },
} as const;

export type DocumentModel = keyof typeof DOCUMENT_MODELS;
export const DOCUMENT_MODEL_KEYS = Object.keys(DOCUMENT_MODELS) as DocumentModel[];

/** Models whose document lists grades: its title carries no academic year. */
export const listsGrades = (model: DocumentModel) => model === "notas" || model === "historico";

/** A kind of document a university issues, as kept in `document_types`. */
export type DocumentType = {
  code: string;
  label: string;
  hint: string;
  days: number;
  feeCents: number;
  model: DocumentModel;
  body: string | null;
  requestable: boolean;
};

/**
 * The kinds every university starts with (the demo seed and the migration
 * that moved them out of code create them). The codes are the ones requests
 * made before then carry.
 */
export const DEFAULT_DOCUMENT_TYPES: readonly Omit<DocumentType, "feeCents">[] = [
  {
    code: "declaracao_matricula",
    label: "Declaração de matrícula",
    hint: "Confirma que está matriculado neste ano lectivo, no seu curso e ano.",
    days: 3,
    model: "matricula",
    body: null,
    requestable: true,
  },
  {
    code: "declaracao_frequencia",
    label: "Declaração de frequência",
    hint: "Confirma que frequenta as aulas do ano lectivo em curso, na sua turma.",
    days: 3,
    model: "frequencia",
    body: null,
    requestable: true,
  },
  {
    code: "certificado_notas",
    label: "Certificado de notas",
    hint: "As disciplinas concluídas, com a nota final de cada uma e a média.",
    days: 10,
    model: "notas",
    body: null,
    requestable: true,
  },
  // Kept for requests from before the list could be changed; the uncertified histórico is always available in the portal.
  {
    code: "historico",
    label: "Histórico académico",
    hint: "Todas as disciplinas com pauta publicada.",
    days: 10,
    model: "historico",
    body: null,
    requestable: false,
  },
];

/** How many kinds a university keeps, retired ones included: the student's list stays short enough to read. */
export const MAX_DOCUMENT_TYPES = 20;

/** The student's data a "texto" document can name, written {nome}, {curso}… in the text. */
export const BODY_FIELDS = {
  nome: "nome completo",
  bi: "n.º do Bilhete de Identidade",
  numero: "n.º de estudante",
  curso: "curso",
  grau: "grau (Licenciatura…)",
  ano: "ano que frequenta (2.º)",
  turma: "turma",
  regime: "regime",
  faculdade: "faculdade",
  ano_lectivo: "ano lectivo em curso",
  universidade: "nome da universidade",
} as const;

export type BodyField = keyof typeof BODY_FIELDS;

const FIELD = /\{([^{}]*)\}/g;

/** What is wrong with a "texto" document's text, or null. */
export function bodyError(body: string) {
  if (body.length < 30) return "Escreva o texto do documento (pelo menos 30 caracteres).";
  if (body.length > 2000) return "No máximo 2 000 caracteres.";
  const unknown = [...body.matchAll(FIELD)].map((m) => m[1]).filter((f) => !(f in BODY_FIELDS));
  if (unknown.length) return `Campo desconhecido: {${unknown[0]}}. Use só os campos da lista.`;
  if (/[{}]/.test(body.replace(FIELD, ""))) return "Há uma chaveta sem par: os campos escrevem-se {nome}.";
  if (!body.includes("{nome}")) return "O texto tem de dizer de quem é: inclua {nome}.";
  return null;
}

/** A "texto" document's text with the student's data in place of the fields: "—" for one the record lacks. */
export function fillBody(body: string, c: Pick<DocumentContent, "student" | "institution" | "academicYear">) {
  const st = c.student;
  const values: Record<BodyField, string | null> = {
    nome: st.fullName,
    bi: st.biNumber,
    numero: st.studentNumber,
    curso: st.course,
    grau: st.degree,
    ano: ordinal(st.yearOfStudy),
    turma: st.classCode,
    regime: (REGIME_LABEL[st.regime as keyof typeof REGIME_LABEL] ?? st.regime).toLowerCase(),
    faculdade: st.faculty,
    ano_lectivo: c.academicYear,
    universidade: c.institution.name,
  };
  return body.replace(FIELD, (_, f: string) => values[f as BodyField] ?? "—");
}

export type DocumentTypeInput = { label: string; hint: string; days: string; fee: string; model: string; body: string };

/**
 * A kind as typed by the administrator, checked: label, the explanation the
 * student reads, the indicative time in working days, the emolumento
 * (kwanzas, empty = free), the model and, for "texto", its text.
 */
export function parseDocumentType(input: DocumentTypeInput): { value: Omit<DocumentType, "code" | "requestable"> } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const clean = (v: string) => v.replace(/\s+/g, " ").trim();
  const label = clean(input.label);
  const hint = clean(input.hint);
  if (label.length < 5) errors.label = "Indique o nome do documento, como o estudante o pede.";
  else if (label.length > 80) errors.label = "No máximo 80 caracteres.";
  if (hint.length < 10) errors.hint = "Explique em poucas palavras o que o documento confirma.";
  else if (hint.length > 200) errors.hint = "No máximo 200 caracteres.";
  const days = /^\d{1,3}$/.test(input.days.trim()) ? Number(input.days.trim()) : NaN;
  if (!(days >= 1 && days <= 60)) errors.days = "De 1 a 60 dias úteis.";
  const feeText = input.fee.trim();
  const fee = feeText ? parseKz(feeText) : 0;
  if (fee === null || !Number.isInteger(fee) || fee < 0 || fee > 100_000_000) errors.fee = "Valor em kwanzas, de 0 a 1 000 000 (vazio ou 0 = sem custo).";
  const model = input.model in DOCUMENT_MODELS ? (input.model as DocumentModel) : null;
  if (!model) errors.model = "Escolha o que o documento diz.";
  // Line breaks separate paragraphs; spaces within a line are tidied.
  const body =
    model === "texto"
      ? input.body
          .replace(/\r\n?/g, "\n")
          .split(/\n{2,}/)
          .map((p) => p.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join("\n\n")
      : null;
  if (body !== null) {
    const e = bodyError(body);
    if (e) errors.body = e;
  }
  if (Object.keys(errors).length) return { errors };
  return { value: { label, hint, days, feeCents: fee!, model: model!, body } };
}

/** A code for a new kind, from its label: "Declaração para bolsa" → "declaracao_para_bolsa". */
export function codeFor(label: string, taken: readonly string[]) {
  const base = fold(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "documento";
  let code = base;
  for (let n = 2; taken.includes(code); n++) code = `${base}_${n}`;
  return code;
}

/** "Esta declaração destina-se a…": the right words for the kind's name. */
export function purposeLead(label: string) {
  const f = fold(label);
  if (f.startsWith("declarac")) return "Esta declaração";
  if (f.startsWith("certidao")) return "Esta certidão";
  if (f.startsWith("certificado")) return "Este certificado";
  if (f.startsWith("atestado")) return "Este atestado";
  return "Este documento";
}

/**
 * The name, model and text an issued document prints. Documents issued since
 * the kinds became editable carry them in their content; older ones are one
 * of the default kinds.
 */
export function printedAs(kind: string, title: string, content: DocumentContent): { label: string; model: DocumentModel; body: string | null } {
  if (content.document) return { body: null, ...content.document };
  const known = DEFAULT_DOCUMENT_TYPES.find((d) => d.code === kind);
  return known ? { label: known.label, model: known.model, body: null } : { label: title, model: "matricula", body: null };
}

export type DocumentStatus = "solicitado" | "em_processamento" | "disponivel" | "levantado" | "recusado" | "anulado";

export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = {
  solicitado: "Pedido recebido",
  em_processamento: "Em preparação",
  disponivel: "Pronto a levantar",
  levantado: "Levantado",
  recusado: "Recusado",
  anulado: "Anulado",
};

/** Issued, so there is a document with a verification code (annulled ones included). */
export const ISSUED_STATUSES: readonly DocumentStatus[] = ["disponivel", "levantado", "anulado"];

/** Requests the Secretaria still has to act on. */
export const OPEN_STATUSES: readonly DocumentStatus[] = ["solicitado", "em_processamento"];

/** What a Secretaria action does, and from which states. */
export const DOCUMENT_TRANSITIONS = {
  iniciar: { from: ["solicitado"], to: "em_processamento" },
  emitir: { from: ["solicitado", "em_processamento"], to: "disponivel" },
  levantar: { from: ["disponivel"], to: "levantado" },
  recusar: { from: ["solicitado", "em_processamento"], to: "recusado" },
  anular: { from: ["disponivel", "levantado"], to: "anulado" },
} as const satisfies Record<string, { from: readonly DocumentStatus[]; to: DocumentStatus }>;

export type DocumentAction = keyof typeof DOCUMENT_TRANSITIONS;

export function canTransition(status: DocumentStatus, action: DocumentAction) {
  return (DOCUMENT_TRANSITIONS[action].from as readonly DocumentStatus[]).includes(status);
}

/* ───────────── Emolumentos ───────────── */

/** Days a student has to pay a document's emolumento after asking for it. */
export const DOCUMENT_FEE_DUE_DAYS = 7;

/**
 * Where a request's emolumento stands. "anulada" means the Tesouraria
 * cancelled the charge (fee waived) or it went with a refused request: either
 * way nothing is owed.
 */
export type FeeState = "sem_custo" | "por_pagar" | "pago" | "anulada";

export const FEE_STATE_LABEL: Record<FeeState, string> = {
  sem_custo: "Sem custo",
  por_pagar: "Emolumento por pagar",
  pago: "Emolumento pago",
  anulada: "Emolumento anulado",
};

export function feeState(fee: { amountCents: number | null; status: string | null; paidCents: number }): FeeState {
  if (fee.amountCents === null) return "sem_custo";
  if (fee.status === "anulada") return "anulada";
  return fee.paidCents >= fee.amountCents ? "pago" : "por_pagar";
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
  /** The kind's name and model when issued, and for "texto" its text filled in. Missing on documents issued before kinds could be changed. */
  document?: { label: string; model: DocumentModel; body?: string | null };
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

/** Whether an open request has waited longer than its kind's indicative time, in working days. */
export function pastDue(days: number, requestedAt: Date, now = new Date()) {
  return workingDaysBetween(todayInLuanda(requestedAt), todayInLuanda(now)) > days;
}
