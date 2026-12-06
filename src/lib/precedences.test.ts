import { describe, expect, it } from "vitest";
import { comesBefore, missingText, planSlot, requiredList } from "./precedences";

const prog = { id: "a", code: "EI102", name: "Programação" };
const poo = { id: "b", code: "EI107", name: "Programação Orientada a Objectos" };
const est = { id: "c", code: "EI106", name: "Estatística" };

describe("precedências in the plano curricular", () => {
  it("allows only a disciplina of an earlier semester of the plan", () => {
    expect(planSlot({ yearOfStudy: 1, semesterNumber: 2 })).toBeLessThan(planSlot({ yearOfStudy: 2, semesterNumber: 1 }));
    expect(comesBefore({ yearOfStudy: 1, semesterNumber: 1 }, { yearOfStudy: 1, semesterNumber: 2 })).toBe(true);
    expect(comesBefore({ yearOfStudy: 1, semesterNumber: 2 }, { yearOfStudy: 2, semesterNumber: 1 })).toBe(true);
    expect(comesBefore({ yearOfStudy: 2, semesterNumber: 1 }, { yearOfStudy: 2, semesterNumber: 1 })).toBe(false);
    expect(comesBefore({ yearOfStudy: 2, semesterNumber: 2 }, { yearOfStudy: 2, semesterNumber: 1 })).toBe(false);
  });

  it("says what is missing, in Portuguese", () => {
    expect(requiredList([])).toBe("");
    expect(requiredList([prog])).toBe("Programação (EI102)");
    expect(requiredList([prog, poo, est])).toBe("Programação (EI102), Programação Orientada a Objectos (EI107) e Estatística (EI106)");
    expect(missingText([est])).toBe("falta a precedência Estatística (EI106)");
    expect(missingText([prog, poo])).toBe("faltam as precedências Programação (EI102) e Programação Orientada a Objectos (EI107)");
  });
});
