import { describe, expect, it } from "vitest";
import { computeFor, computeOutcome, computeResitOutcome, DEFAULT_RULES, resultLabel, roundGrade, validateRules } from "./grading";

describe("computeOutcome with default rules (50/50, half-up, pass at 10)", () => {
  it.each([
    ["Matemática", 14, 15, 15, "aprovado"],
    ["Programação", 16, 13, 15, "aprovado"],
    ["Estatística", 9, 8, 9, "reprovado"],
  ] as const)("%s: %d + %d → %d %s", (_, continuous, exam, final, result) => {
    expect(computeOutcome({ continuous, exam }, DEFAULT_RULES)).toEqual({ final, result });
  });

  it("is pending until the exam grade exists", () => {
    expect(computeOutcome({ continuous: 12, exam: null }, DEFAULT_RULES)).toEqual({
      final: null,
      result: "pendente",
    });
  });

  it("passes exactly at the pass mark", () => {
    expect(computeOutcome({ continuous: 10, exam: 9 }, DEFAULT_RULES).result).toBe("aprovado"); // 9.5 → 10
    expect(computeOutcome({ continuous: 9, exam: 9.9 }, DEFAULT_RULES).result).toBe("reprovado"); // 9.45 → 9
  });
});

describe("configurable regulations", () => {
  const rules = {
    ...DEFAULT_RULES,
    continuousWeight: 40,
    examWeight: 60,
    examAdmissionMin: 7,
    exemptionMin: 14,
    examMin: 7,
  };

  it("exempts strong continuous grades from the exam", () => {
    expect(computeOutcome({ continuous: 15, exam: null }, rules)).toEqual({
      final: 15,
      result: "dispensado",
    });
  });

  it("excludes students below the admission threshold", () => {
    expect(computeOutcome({ continuous: 6, exam: null }, rules).result).toBe("excluido");
  });

  it("excludes students below the attendance minimum, whatever their grades", () => {
    expect(computeOutcome({ continuous: 18, exam: 17, excludedForAbsence: true }, rules)).toEqual({ final: 18, result: "excluido" });
    // No grade needed: the exclusion is not pending.
    expect(computeOutcome({ continuous: null, exam: null, excludedForAbsence: true }, rules)).toEqual({ final: null, result: "excluido" });
    expect(resultLabel("excluido", true)).toBe("Excluído por faltas");
    expect(resultLabel("excluido")).toBe("Excluído");
  });

  it("fails when the exam is below its minimum, even with a passing average", () => {
    expect(computeOutcome({ continuous: 13, exam: 6 }, rules)).toEqual({
      final: 9,
      result: "reprovado",
    });
  });

  it("marks absent students", () => {
    expect(computeOutcome({ continuous: 11, exam: null, examAbsent: true }, rules).result).toBe(
      "faltou",
    );
  });

  it("applies the configured weights", () => {
    // 12×0.4 + 11×0.6 = 11.4 → 11
    expect(computeOutcome({ continuous: 12, exam: 11 }, rules).final).toBe(11);
  });
});

describe("roundGrade", () => {
  it("rounds half up without float artefacts", () => {
    expect(roundGrade(14.5, DEFAULT_RULES)).toBe(15);
    expect(roundGrade(9.45, { rounding: "half_up", decimals: 1 })).toBe(9.5);
    expect(roundGrade(9.99, { rounding: "floor", decimals: 0 })).toBe(9);
  });
});

describe("validateRules", () => {
  it("rejects weights that do not sum to 100", () => {
    expect(validateRules({ ...DEFAULT_RULES, examWeight: 40 })).toHaveLength(1);
  });
  it("accepts the default regulation", () => {
    expect(validateRules(DEFAULT_RULES)).toEqual([]);
  });
});

describe("recurso and época especial", () => {
  it("takes the resit exam as the final grade by default", () => {
    expect(computeResitOutcome({ continuous: 6, exam: 13 }, DEFAULT_RULES)).toEqual({ final: 13, result: "aprovado" });
    expect(computeResitOutcome({ continuous: 18, exam: 8 }, DEFAULT_RULES)).toEqual({ final: 8, result: "reprovado" });
  });

  it("weighs it with the época normal's continuous grade when the regulation says so", () => {
    const rules = { ...DEFAULT_RULES, resitRule: "ponderada" as const };
    expect(computeResitOutcome({ continuous: 8, exam: 13 }, rules)).toEqual({ final: 11, result: "aprovado" }); // 10.5 → 11
    expect(computeResitOutcome({ continuous: 4, exam: 13 }, rules).result).toBe("reprovado"); // 8.5 → 9
  });

  it("records a missed resit as faltou, and keeps the exam minimum", () => {
    expect(computeResitOutcome({ continuous: 12, exam: null, examAbsent: true }, DEFAULT_RULES)).toEqual({ final: null, result: "faltou" });
    expect(computeResitOutcome({ continuous: 12, exam: null }, DEFAULT_RULES).result).toBe("pendente");
    const strict = { ...DEFAULT_RULES, resitRule: "ponderada" as const, examMin: 8 };
    expect(computeResitOutcome({ continuous: 20, exam: 7 }, strict)).toEqual({ final: 14, result: "reprovado" });
  });

  it("ignores exemption, admission and absence exclusion, which belong to the época normal", () => {
    const rules = { ...DEFAULT_RULES, exemptionMin: 14, examAdmissionMin: 7 };
    expect(computeFor("recurso", { continuous: 15, exam: 9, excludedForAbsence: true }, rules)).toEqual({ final: 9, result: "reprovado" });
    expect(computeFor("especial", { continuous: 5, exam: 12 }, rules)).toEqual({ final: 12, result: "aprovado" });
    expect(computeFor("normal", { continuous: 15, exam: 9 }, rules).result).toBe("dispensado");
  });
});
