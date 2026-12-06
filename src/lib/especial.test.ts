import { describe, expect, it } from "vitest";
import { admissionsFromForm, parseEspecialAdmission, reasonTally } from "./especial";

describe("a reason for the época especial", () => {
  it("is one of the regulation's grounds, with a note where the ground needs one", () => {
    expect(parseEspecialAdmission({ studentId: "a", reason: "finalista" })).toEqual({ value: { studentId: "a", reason: "finalista", note: null } });
    expect(parseEspecialAdmission({ studentId: "a", reason: "doenca", note: "  Internada   no hospital " })).toEqual({
      value: { studentId: "a", reason: "doenca", note: "Internada no hospital" },
    });
    expect(parseEspecialAdmission({ studentId: "a", reason: "ferias" })).toEqual({ error: "Escolha o motivo da admissão." });
    expect(parseEspecialAdmission({ studentId: "a", reason: "estatuto", note: "atl" })).toMatchObject({ error: expect.stringMatching(/explique/) });
    expect(parseEspecialAdmission({ studentId: "a", reason: "estatuto", note: "Atleta da selecção nacional" })).toHaveProperty("value");
    expect(parseEspecialAdmission({ studentId: "a", reason: "outro", note: "x".repeat(301) })).toMatchObject({ error: expect.stringMatching(/300/) });
  });

  it("is counted by ground for the log", () => {
    expect(reasonTally([{ reason: "finalista" }, { reason: "trabalhador_estudante" }, { reason: "trabalhador_estudante" }])).toBe(
      "2 × trabalhador-estudante, 1 × finalista",
    );
  });

  it("is read from the form, one per student ticked", () => {
    const form = new FormData();
    form.append("estudante", "s1");
    form.append("estudante", "s2");
    form.set("motivo:s1", "finalista");
    form.set("motivo:s2", "outro");
    form.set("nota:s2", "Missão de serviço no estrangeiro");
    form.set("motivo:s3", "doenca"); // not ticked
    expect(admissionsFromForm(form)).toEqual([
      { studentId: "s1", reason: "finalista", note: "" },
      { studentId: "s2", reason: "outro", note: "Missão de serviço no estrangeiro" },
    ]);
  });
});
