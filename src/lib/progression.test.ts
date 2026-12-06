import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_OWED, DEFAULT_MAX_OWED_CREDITS, progressionRule, ruleText, suggestProgression, type ProgressionRule } from "./progression";

const byDisciplinas: ProgressionRule = { by: "disciplinas", maxOwed: 2, maxCredits: 12 };
const base = { yearOfStudy: 2, durationYears: 4, rule: byDisciplinas };
/** n disciplinas of 6 credits owed, m without a result. */
const standing = (owed: number, unpublished: number, credits = 6) => ({ owed, unpublished, owedCredits: owed * credits, unpublishedCredits: unpublished * credits });

describe("transição de ano", () => {
  it("moves up with everything passed, or with up to the allowed disciplinas em atraso", () => {
    expect(suggestProgression({ ...base, ...standing(0, 0) })).toMatchObject({ kind: "transita", year: 3, reason: "Todas as disciplinas aprovadas." });
    expect(suggestProgression({ ...base, ...standing(2, 0) })).toMatchObject({ kind: "transita", year: 3, reason: "Transita com 2 disciplinas em atraso." });
  });

  it("repeats the year with too many em atraso", () => {
    expect(suggestProgression({ ...base, ...standing(3, 0) })).toMatchObject({ kind: "repete", year: 2 });
    expect(suggestProgression({ ...base, rule: { ...byDisciplinas, maxOwed: 0 }, ...standing(1, 0) })).toMatchObject({
      kind: "repete",
      year: 2,
      reason: "1 disciplina em atraso; transita com 0 no máximo.",
    });
  });

  it("asks for a decision while results that could change it are missing", () => {
    expect(suggestProgression({ ...base, ...standing(1, 2) })).toMatchObject({ kind: "rever", year: 3 });
    expect(suggestProgression({ ...base, ...standing(0, 2) })).toMatchObject({ kind: "transita", year: 3 }); // even failing both, still within 2
  });

  it("in the last year: conclude, repeat or decide", () => {
    const last = { ...base, yearOfStudy: 4 };
    expect(suggestProgression({ ...last, ...standing(0, 0) }).kind).toBe("conclui");
    expect(suggestProgression({ ...last, ...standing(1, 0) })).toMatchObject({ kind: "repete", year: 4 });
    expect(suggestProgression({ ...last, ...standing(0, 1) })).toMatchObject({ kind: "rever", year: 4 });
  });

  it("counting credits, weighs each disciplina: three light ones may pass where two heavy ones don't", () => {
    const rule: ProgressionRule = { by: "creditos", maxOwed: 2, maxCredits: 12 };
    expect(suggestProgression({ ...base, rule, ...standing(3, 0, 3) })).toEqual({ kind: "transita", year: 3, reason: "Transita com 3 disciplinas em atraso (9 créditos)." });
    expect(suggestProgression({ ...base, rule, owed: 2, unpublished: 0, owedCredits: 14, unpublishedCredits: 0 })).toEqual({
      kind: "repete",
      year: 2,
      reason: "2 disciplinas em atraso (14 créditos); transita com 12 créditos no máximo.",
    });
    // Within the limit only if what is still to come passes: a decision.
    expect(suggestProgression({ ...base, rule, ...standing(1, 2) })).toEqual({
      kind: "rever",
      year: 3,
      reason: "1 disciplina em atraso (6 créditos) e 2 disciplinas sem nota publicada (12 créditos): confirme antes de renovar.",
    });
    expect(suggestProgression({ ...base, rule, yearOfStudy: 4, ...standing(1, 0) }).reason).toBe("Último ano, com 1 disciplina em atraso (6 créditos).");
  });

  it("counting both, moves up only within each limit", () => {
    const rule: ProgressionRule = { by: "ambos", maxOwed: 2, maxCredits: 12 };
    expect(suggestProgression({ ...base, rule, ...standing(2, 0) }).kind).toBe("transita"); // 2 and 12: both reached, not passed
    expect(suggestProgression({ ...base, rule, ...standing(3, 0, 3) })).toMatchObject({
      kind: "repete",
      reason: "3 disciplinas em atraso (9 créditos); transita com 2 disciplinas e 12 créditos no máximo.",
    });
    expect(suggestProgression({ ...base, rule, owed: 1, unpublished: 0, owedCredits: 13, unpublishedCredits: 0 }).kind).toBe("repete");
  });

  it("says the rule in a sentence", () => {
    expect(ruleText(byDisciplinas)).toBe("Transita com até 2 disciplinas em atraso");
    expect(ruleText({ ...byDisciplinas, maxOwed: 1 })).toBe("Transita com até 1 disciplina em atraso");
    expect(ruleText({ by: "creditos", maxOwed: 0, maxCredits: 12 })).toBe("Transita com até 12 créditos em atraso"); // the disciplinas' limit doesn't count
    expect(ruleText({ by: "ambos", maxOwed: 2, maxCredits: 12 })).toBe("Transita com até 2 disciplinas e 12 créditos em atraso");
    expect(ruleText({ by: "ambos", maxOwed: 2, maxCredits: 0 })).toBe("Transita só com todas as disciplinas aprovadas");
  });

  it("counts 2 disciplinas unless the university says otherwise", () => {
    expect(progressionRule({})).toEqual({ by: "disciplinas", maxOwed: DEFAULT_MAX_OWED, maxCredits: DEFAULT_MAX_OWED_CREDITS });
    expect(progressionRule(null)).toEqual({ by: "disciplinas", maxOwed: 2, maxCredits: 12 });
    expect(progressionRule({ maxOwedToProgress: 0, progressionBy: "ambos", maxOwedCreditsToProgress: 30 })).toEqual({ by: "ambos", maxOwed: 0, maxCredits: 30 });
    // Something else stored counts disciplinas.
    expect(progressionRule({ progressionBy: "media" as never }).by).toBe("disciplinas");
  });
});
