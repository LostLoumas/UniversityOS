import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_OWED, maxOwedToProgress, suggestProgression } from "./progression";

const base = { yearOfStudy: 2, durationYears: 4, maxOwed: 2 };

describe("transição de ano", () => {
  it("moves up with everything passed, or with up to the allowed disciplinas em atraso", () => {
    expect(suggestProgression({ ...base, owed: 0, unpublished: 0 })).toMatchObject({ kind: "transita", year: 3, reason: "Todas as disciplinas aprovadas." });
    expect(suggestProgression({ ...base, owed: 2, unpublished: 0 })).toMatchObject({ kind: "transita", year: 3, reason: "Transita com 2 disciplinas em atraso." });
  });

  it("repeats the year with too many em atraso", () => {
    expect(suggestProgression({ ...base, owed: 3, unpublished: 0 })).toMatchObject({ kind: "repete", year: 2 });
    expect(suggestProgression({ ...base, maxOwed: 0, owed: 1, unpublished: 0 })).toMatchObject({ kind: "repete", year: 2, reason: "1 disciplina em atraso; transita com 0 no máximo." });
  });

  it("asks for a decision while results that could change it are missing", () => {
    expect(suggestProgression({ ...base, owed: 1, unpublished: 2 })).toMatchObject({ kind: "rever", year: 3 });
    expect(suggestProgression({ ...base, owed: 0, unpublished: 2 })).toMatchObject({ kind: "transita", year: 3 }); // even failing both, still within 2
  });

  it("in the last year: conclude, repeat or decide", () => {
    const last = { ...base, yearOfStudy: 4 };
    expect(suggestProgression({ ...last, owed: 0, unpublished: 0 }).kind).toBe("conclui");
    expect(suggestProgression({ ...last, owed: 1, unpublished: 0 })).toMatchObject({ kind: "repete", year: 4 });
    expect(suggestProgression({ ...last, owed: 0, unpublished: 1 })).toMatchObject({ kind: "rever", year: 4 });
  });

  it("allows 2 em atraso unless the university says otherwise", () => {
    expect(maxOwedToProgress({})).toBe(DEFAULT_MAX_OWED);
    expect(maxOwedToProgress({ maxOwedToProgress: 0 })).toBe(0);
  });
});
