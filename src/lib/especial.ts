/**
 * Why a student sits the época especial: the regulation's grounds, as the
 * Secretaria records them when admitting each one. A note says more (which
 * employer, which hospital); for the last two grounds it is what explains it.
 */

export const ESPECIAL_REASONS = {
  trabalhador_estudante: { label: "Trabalhador-estudante", needsNote: false },
  finalista: { label: "Finalista", needsNote: false },
  doenca: { label: "Doença ou internamento", needsNote: false },
  maternidade: { label: "Maternidade ou paternidade", needsNote: false },
  estatuto: { label: "Outro estatuto especial", needsNote: true },
  outro: { label: "Outro motivo", needsNote: true },
} as const;

export type EspecialReason = keyof typeof ESPECIAL_REASONS;
export const ESPECIAL_REASON_KEYS = Object.keys(ESPECIAL_REASONS) as EspecialReason[];

export type EspecialAdmissionInput = { studentId: string; reason: string; note?: string };
export type EspecialAdmission = { studentId: string; reason: EspecialReason; note: string | null };

export const ESPECIAL_NOTE_MAX = 300;

/** One admission checked: a known reason, and a note where the reason needs one. Errors by field. */
export function parseEspecialAdmission(input: EspecialAdmissionInput): { value: EspecialAdmission } | { error: string } {
  const reason = input.reason as EspecialReason;
  if (!(reason in ESPECIAL_REASONS)) return { error: "Escolha o motivo da admissão." };
  const note = (input.note ?? "").replace(/\s+/g, " ").trim();
  if (note.length > ESPECIAL_NOTE_MAX) return { error: `A observação tem no máximo ${ESPECIAL_NOTE_MAX} caracteres.` };
  if (ESPECIAL_REASONS[reason].needsNote && note.length < 5) return { error: `Com "${ESPECIAL_REASONS[reason].label}", explique na observação.` };
  return { value: { studentId: input.studentId, reason, note: note || null } };
}

/** "2 trabalhadores-estudantes, 1 finalista": how many were admitted on each ground. */
export function reasonTally(admissions: { reason: EspecialReason }[]) {
  const counts = new Map<EspecialReason, number>();
  for (const a of admissions) counts.set(a.reason, (counts.get(a.reason) ?? 0) + 1);
  return ESPECIAL_REASON_KEYS.filter((k) => counts.has(k))
    .map((k) => `${counts.get(k)} × ${ESPECIAL_REASONS[k].label.toLowerCase()}`)
    .join(", ");
}

/** The admissions typed in the form that opens the pauta: a checkbox per student, with `motivo:<id>` and `nota:<id>`. */
export function admissionsFromForm(form: { getAll(k: string): unknown[]; get(k: string): unknown }): EspecialAdmissionInput[] {
  return form.getAll("estudante").map((v) => {
    const studentId = String(v);
    return { studentId, reason: String(form.get(`motivo:${studentId}`) ?? ""), note: String(form.get(`nota:${studentId}`) ?? "") };
  });
}
