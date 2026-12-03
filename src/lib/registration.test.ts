import { describe, expect, it } from "vitest";
import {
  csvTemplate,
  csvToRows,
  emailLocalPart,
  generateActivationCode,
  normalizeActivationCode,
  parseCsv,
  tidyName,
  validateStudentRow,
  type RegistrationContext,
  type StudentRowInput,
} from "./registration";
import { parseDateDMY } from "./locale";

const ctx: RegistrationContext = {
  currentYear: 2026,
  courses: [{ id: "c-ei", code: "EI", name: "Engenharia Informática", durationYears: 5 }],
  classGroups: [
    { id: "cg-1", code: "EI1-M1", courseId: "c-ei", yearOfStudy: 1, regime: "regular" },
    { id: "cg-2", code: "EI2-M1", courseId: "c-ei", yearOfStudy: 2, regime: "regular" },
  ],
};

const valid: StudentRowInput = {
  nome: "LOURENÇO MANUEL DA COSTA",
  bi: "005678123la042",
  data_nascimento: "15/03/2006",
  genero: "masculino",
  telefone: "+244 923 456 789",
  provincia: "huila",
  municipio: "Lubango",
  curso: "ei",
  ano: "1",
  turma: "EI1-M1",
  regime: "Pós-laboral",
  ano_ingresso: "2026",
};

describe("validateStudentRow", () => {
  it("normalises a valid row", () => {
    const r = validateStudentRow(valid, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      fullName: "Lourenço Manuel da Costa",
      biNumber: "005678123LA042",
      birthDate: "2006-03-15",
      gender: "M",
      phone: "+244923456789",
      province: "Huíla",
      courseId: "c-ei",
      classGroupId: "cg-1",
      regime: "pos_laboral",
      studentNumber: null,
    });
  });

  it("reports every invalid field in Portuguese", () => {
    const r = validateStudentRow(
      { ...valid, nome: "Lourenço", bi: "123", data_nascimento: "31/02/2006", telefone: "222 000 000", turma: "EI2-M1" },
      ctx,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["bi", "data_nascimento", "nome", "telefone", "turma"]);
    expect(r.errors.turma).toMatch(/2\.º ano/);
  });

  it("rejects a course the university doesn't have and a year beyond its duration", () => {
    const r = validateStudentRow({ ...valid, curso: "MED", turma: "" }, ctx);
    expect(r.ok || r.errors.curso).toBeTruthy();
    const r2 = validateStudentRow({ ...valid, ano: "6", turma: "" }, ctx);
    expect(!r2.ok && r2.errors.ano).toMatch(/entre 1 e 5/);
  });

  it("defaults the regime and accepts an existing student number", () => {
    const r = validateStudentRow({ ...valid, regime: "", numero: "20190042" }, ctx);
    expect(r.ok && r.data.regime).toBe("regular");
    expect(r.ok && r.data.studentNumber).toBe("20190042");
  });

  it("takes the regime from the turma when left blank", () => {
    const night = { ...ctx, classGroups: [...ctx.classGroups, { id: "cg-n", code: "EI1-N1", courseId: "c-ei", yearOfStudy: 1, regime: "pos_laboral" as const }] };
    const r = validateStudentRow({ ...valid, turma: "ei1-n1", regime: "" }, night);
    expect(r.ok && r.data.regime).toBe("pos_laboral");
  });
});

describe("CSV import", () => {
  it("reads Excel's semicolon export with quotes, accents and a BOM", () => {
    const text = '﻿nome;bi;morada\r\n"Silva; Ana";005678123LA042;"Rua ""A"", 5"\r\n\r\n';
    expect(parseCsv(text)).toEqual({
      header: ["nome", "bi", "morada"],
      rows: [["Silva; Ana", "005678123LA042", 'Rua "A", 5']],
    });
  });

  it("reads comma-separated files", () => {
    expect(parseCsv("nome,bi\nAna Silva,1\n").rows).toEqual([["Ana Silva", "1"]]);
  });

  it("the template round-trips and its example row is valid", () => {
    const { inputs, missing, unknown } = csvToRows(csvTemplate());
    expect(missing).toEqual([]);
    expect(unknown).toEqual([]);
    expect(validateStudentRow(inputs[0], ctx).ok).toBe(true);
  });

  it("flags missing required columns", () => {
    expect(csvToRows("nome;bi\nAna Silva;005678123LA042").missing).toContain("curso");
  });
});

describe("helpers", () => {
  it("parses DD/MM/YYYY strictly", () => {
    expect(parseDateDMY("5/3/2006")).toBe("2006-03-05");
    expect(parseDateDMY("29/02/2023")).toBeNull();
    expect(parseDateDMY("2006-03-05")).toBeNull();
  });

  it("builds email names without accents", () => {
    expect(emailLocalPart("Lourenço Manuel Tchiyevo")).toBe("lourenco.tchiyevo");
  });

  it("tidies names typed in capitals but leaves mixed case alone", () => {
    expect(tidyName("ANA DOS SANTOS")).toBe("Ana dos Santos");
    expect(tidyName("Ana McDonald")).toBe("Ana McDonald");
  });

  it("generates readable codes and accepts them loosely", () => {
    const code = generateActivationCode();
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(normalizeActivationCode(code.toLowerCase().replace("-", " "))).toBe(code);
    expect(normalizeActivationCode("ABC")).toBeNull();
  });
});
