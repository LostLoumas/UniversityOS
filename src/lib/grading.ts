/**
 * Grading engine. Pure functions — no database access — so each university's
 * regulamento de avaliação can be expressed as data (`GradingRules`) and tested.
 */

export type GradingRules = {
  scaleMin: number;
  scaleMax: number;
  passMark: number;
  continuousWeight: number; // percent
  examWeight: number; // percent
  examAdmissionMin: number | null;
  exemptionMin: number | null;
  examMin: number | null;
  rounding: "half_up" | "floor" | "none";
  decimals: number;
  /**
   * The final grade in a recurso or época especial exam: the exam alone
   * ("exame"), or weighted with the época normal's avaliação contínua like a
   * normal exam ("ponderada"). Missing in rules frozen before it existed: "exame".
   */
  resitRule?: "exame" | "ponderada";
};

export type Epoch = "normal" | "recurso" | "especial";

/** Order of the épocas: the latest published one a student sat is the result in force. */
export const EPOCH_RANK: Record<Epoch, number> = { normal: 0, recurso: 1, especial: 2 };

export const RESIT_RULE_LABEL: Record<NonNullable<GradingRules["resitRule"]>, string> = {
  exame: "A nota do exame de recurso ou especial é a nota final",
  ponderada: "O exame de recurso ou especial entra na média com a avaliação contínua, como o exame normal",
};

export type GradeInput = {
  continuous: number | null;
  exam: number | null;
  examAbsent?: boolean;
  /** Below the attendance minimum: loses the right to sit the exam, whatever the grades. */
  excludedForAbsence?: boolean;
};

export type GradeResult =
  | "pendente"
  | "aprovado"
  | "reprovado"
  | "dispensado"
  | "excluido"
  | "faltou";

export type GradeOutcome = { final: number | null; result: GradeResult };

export const DEFAULT_RULES: GradingRules = {
  scaleMin: 0,
  scaleMax: 20,
  passMark: 10,
  continuousWeight: 50,
  examWeight: 50,
  examAdmissionMin: null,
  exemptionMin: null,
  examMin: null,
  rounding: "half_up",
  decimals: 0,
  resitRule: "exame",
};

export function roundGrade(value: number, rules: Pick<GradingRules, "rounding" | "decimals">) {
  const f = 10 ** rules.decimals;
  // Epsilon guards against binary artefacts such as 14.499999999.
  if (rules.rounding === "half_up") return Math.floor(value * f + 0.5 + 1e-9) / f;
  if (rules.rounding === "floor") return Math.floor(value * f + 1e-9) / f;
  return Math.round(value * 100) / 100;
}

export function isValidGrade(value: number, rules: Pick<GradingRules, "scaleMin" | "scaleMax">) {
  return Number.isFinite(value) && value >= rules.scaleMin && value <= rules.scaleMax;
}

export function validateRules(rules: GradingRules): string[] {
  const errors: string[] = [];
  if (rules.scaleMax <= rules.scaleMin) errors.push("A escala máxima deve ser superior à mínima.");
  if (rules.passMark < rules.scaleMin || rules.passMark > rules.scaleMax)
    errors.push("A nota mínima de aprovação deve estar dentro da escala.");
  if (rules.continuousWeight + rules.examWeight !== 100)
    errors.push("Os pesos da avaliação contínua e do exame devem somar 100%.");
  for (const [label, v] of [
    ["admissão a exame", rules.examAdmissionMin],
    ["dispensa", rules.exemptionMin],
    ["nota mínima de exame", rules.examMin],
  ] as const) {
    if (v !== null && !isValidGrade(v, rules)) errors.push(`O limite de ${label} está fora da escala.`);
  }
  if (rules.decimals < 0 || rules.decimals > 2) errors.push("Use entre 0 e 2 casas decimais.");
  return errors;
}

export function computeOutcome(input: GradeInput, rules: GradingRules): GradeOutcome {
  const { continuous, exam, examAbsent } = input;
  // Exclusion for absences comes first: it needs no grade, and no grade undoes it.
  if (input.excludedForAbsence) {
    return { final: continuous === null ? null : roundGrade(continuous, rules), result: "excluido" };
  }
  if (continuous === null) return { final: null, result: "pendente" };

  const c = roundGrade(continuous, rules);

  if (rules.exemptionMin !== null && continuous >= rules.exemptionMin) {
    return { final: c, result: "dispensado" };
  }
  if (rules.examAdmissionMin !== null && continuous < rules.examAdmissionMin) {
    return { final: c, result: "excluido" };
  }
  if (examAbsent) return { final: c, result: "faltou" };
  if (exam === null) return { final: null, result: "pendente" };

  const weighted =
    (continuous * rules.continuousWeight + exam * rules.examWeight) / 100;
  const final = roundGrade(weighted, rules);

  if (rules.examMin !== null && exam < rules.examMin) return { final, result: "reprovado" };
  return { final, result: final >= rules.passMark ? "aprovado" : "reprovado" };
}

/**
 * A recurso or época especial exam. Only students admitted to it are on the
 * pauta, so no exemption, admission minimum or absence exclusion applies; the
 * avaliação contínua is the época normal's, carried over.
 */
export function computeResitOutcome(input: GradeInput, rules: GradingRules): GradeOutcome {
  const { continuous, exam, examAbsent } = input;
  if (examAbsent) return { final: null, result: "faltou" };
  if (exam === null) return { final: null, result: "pendente" };
  const weighted = rules.resitRule === "ponderada" && continuous !== null;
  const final = roundGrade(weighted ? (continuous * rules.continuousWeight + exam * rules.examWeight) / 100 : exam, rules);
  if (rules.examMin !== null && exam < rules.examMin) return { final, result: "reprovado" };
  return { final, result: final >= rules.passMark ? "aprovado" : "reprovado" };
}

/** The outcome by the rules of the pauta's epoch. */
export function computeFor(epoch: Epoch, input: GradeInput, rules: GradingRules): GradeOutcome {
  return epoch === "normal" ? computeOutcome(input, rules) : computeResitOutcome(input, rules);
}

/** "Excluído por faltas" when the exclusion came from attendance, otherwise the plain label. */
export function resultLabel(result: GradeResult, excludedForAbsence = false) {
  return result === "excluido" && excludedForAbsence ? "Excluído por faltas" : RESULT_LABEL[result];
}

export function isPassing(result: GradeResult) {
  return result === "aprovado" || result === "dispensado";
}

export const RESULT_LABEL: Record<GradeResult, string> = {
  pendente: "Pendente",
  aprovado: "Aprovado",
  reprovado: "Reprovado",
  dispensado: "Dispensado",
  excluido: "Excluído",
  faltou: "Faltou",
};
