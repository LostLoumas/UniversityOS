import { addDays } from "@/lib/attendance";
import { parseKz } from "@/lib/finance";

/**
 * The exam fees of the resits: the taxa de recurso and the época especial's,
 * paid per disciplina by each student admitted. The administrator sets the
 * university's amounts under Definições; a course's fee plan may set its own
 * for the year. A fee is charged when the student is admitted (the recurso
 * pauta opening, or the Secretaria admitting them to the época especial) and
 * paid at the Tesouraria like any charge. A student who won't sit the exam
 * withdraws before it starts, and the unpaid charge is cancelled. Optionally,
 * only students who have paid may have an exam grade entered. The Secretaria
 * may exempt a student from these fees for good (on their record: they aren't
 * charged) or waive one unpaid charge on a pauta; either way, with a reason.
 */

export type ResitEpoch = "recurso" | "especial";

/** The fee's name in a sentence, and the exam's in a charge's description. */
export const RESIT_FEE_NAME: Record<ResitEpoch, string> = { recurso: "taxa de recurso", especial: "taxa da época especial" };
export const RESIT_EXAM_NAME: Record<ResitEpoch, string> = { recurso: "Exame de recurso", especial: "Exame da época especial" };

/** Days a student has to pay, unless the exam comes sooner. */
export const RECURSO_FEE_DUE_DAYS = 7;

/** The most the fee may be: 1 000 000 Kz, in cêntimos. */
export const MAX_RECURSO_FEE_CENTS = 100_000_000;

/** The university's fee in force, in cêntimos; 0 = none. */
export const recursoFeeCents = (settings: { recursoFeeCents?: number } | null | undefined) => settings?.recursoFeeCents ?? 0;
export const especialFeeCents = (settings: { especialFeeCents?: number } | null | undefined) => settings?.especialFeeCents ?? 0;

/** Whether only students who paid may have an exam grade entered. */
export const resitFeeRequired = (settings: { resitFeeRequired?: boolean } | null | undefined) => settings?.resitFeeRequired ?? false;

/** What a student of this course pays for this epoch: the course's fee plan's own amount, else the university's. */
export function resitFeeFor(
  epoch: ResitEpoch,
  settings: { recursoFeeCents?: number; especialFeeCents?: number } | null | undefined,
  plan: { recursoFeeCents: number | null; especialFeeCents: number | null } | null | undefined,
) {
  if (epoch === "recurso") return plan?.recursoFeeCents ?? recursoFeeCents(settings);
  return plan?.especialFeeCents ?? especialFeeCents(settings);
}

/** The fee as typed in Definições: empty or 0 = no fee; null when it isn't an amount in range. (In a fee plan, empty means the university's.) */
export function parseRecursoFee(input: string): number | null {
  const t = input.trim();
  if (!t) return 0;
  const cents = parseKz(t);
  return cents !== null && Number.isInteger(cents) && cents >= 0 && cents <= MAX_RECURSO_FEE_CENTS ? cents : null;
}

/**
 * When the fee is due (YYYY-MM-DD): a week from today, or the day before the
 * recurso exam when that comes sooner, never before today.
 */
export function recursoFeeDueDate(today: string, examDay: string | null) {
  const week = addDays(today, RECURSO_FEE_DUE_DAYS);
  if (!examDay) return week;
  const eve = addDays(examDay, -1);
  if (eve < today) return today;
  return eve < week ? eve : week;
}

export type RecursoFeeState = "paga" | "por_pagar" | "em_atraso" | "anulada" | "isenta";

export const RECURSO_FEE_STATE_LABEL: Record<RecursoFeeState, string> = {
  paga: "Taxa paga",
  por_pagar: "Taxa por pagar",
  em_atraso: "Taxa em atraso",
  anulada: "Taxa anulada",
  isenta: "Taxa isenta",
};

/**
 * Where a student's fee stands, from its charge. "isenta": waived by the
 * Secretaria with a reason; "anulada": cancelled by the Tesouraria, or when
 * the student withdrew.
 */
export function recursoFeeState(
  invoice: { status: "pendente" | "parcial" | "paga" | "anulada"; dueDate: string },
  today: string,
  exempted = false,
): RecursoFeeState {
  if (invoice.status === "paga") return "paga";
  if (invoice.status === "anulada") return exempted ? "isenta" : "anulada";
  return invoice.dueDate < today ? "em_atraso" : "por_pagar";
}

/** A Secretaria's reason for withdrawing a student: tidied, 5 to 300 characters; an error otherwise. */
export function withdrawalReason(input: string): { value: string } | { error: string } {
  const t = input.replace(/\s+/g, " ").trim();
  if (t.length < 5) return { error: "Indique o motivo (pelo menos 5 caracteres): o estudante é informado." };
  if (t.length > 300) return { error: "O motivo tem no máximo 300 caracteres." };
  return { value: t };
}

/** The reason for an exemption (for good, or from one charge): the same rules, worded for it. */
export function exemptionReason(input: string): { value: string } | { error: string } {
  const r = withdrawalReason(input);
  return "error" in r && r.error.startsWith("Indique") ? { error: "Indique o motivo da isenção (pelo menos 5 caracteres): o estudante é informado." } : r;
}

/** Whether the fee still stands between the student and the exam: owed and not paid in full. */
export const feeOwed = (state: RecursoFeeState) => state === "por_pagar" || state === "em_atraso";
