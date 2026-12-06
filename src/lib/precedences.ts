/**
 * Precedências: a disciplina of the plano curricular may require others of
 * the same course, earlier in the plan, before a student takes it. A
 * precedence is met when the student has passed the required disciplina (in
 * a published pauta, any época), or is still taking it: enrolled in it with
 * the result not final yet (the época normal pauta not published, or a resit
 * they are admitted to not published), or about to take it in the same
 * matrícula, a semester earlier.
 *
 * The portal checks them when it puts a student in a disciplina (renewing the
 * matrícula, changing turma, a disciplina owed, opening a turma's
 * disciplinas): a disciplina whose precedence isn't met is left out, and the
 * Secretaria is told which and why. A student who fails a required disciplina
 * while already enrolled in what depends on it is flagged, not removed: the
 * Secretaria decides. Results from outside the portal (a transfer) aren't
 * known, so registering a student checks nothing.
 */

/** How many disciplinas one may require. */
export const MAX_PRECEDENCES = 6;

type InPlan = { yearOfStudy: number; semesterNumber: number };

/** The disciplina's place in the plan: one per semester. */
export const planSlot = (d: InPlan) => d.yearOfStudy * 2 + d.semesterNumber;

/** Whether `required` comes in an earlier semester of the plan than `discipline`: only then may it be a precedence. */
export const comesBefore = (required: InPlan, discipline: InPlan) => planSlot(required) < planSlot(discipline);

export type Required = { id: string; code: string; name: string };

/** "Programação (EI102)", "Matemática (EI101) e Álgebra Linear (EI103)". */
export function requiredList(missing: Required[]) {
  const names = missing.map((m) => `${m.name} (${m.code})`);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
}

/** Why a student can't take a disciplina: "falta a precedência Programação (EI102)". */
export const missingText = (missing: Required[]) => `falta${missing.length === 1 ? " a precedência" : "m as precedências"} ${requiredList(missing)}`;
