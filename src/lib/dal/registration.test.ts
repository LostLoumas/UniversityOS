import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { csvTemplate, validateStudentRow, type StudentRegistration, type StudentRowInput } from "@/lib/registration";
import {
  activateAccount,
  getRegistrationContext,
  getStudentForSecretaria,
  listStudents,
  previewImport,
  registerStudents,
  reissueActivation,
  RegistrationError,
} from "./registration";

/**
 * Secretaria registration, spreadsheet import and account activation against
 * the seeded demo university in an in-memory PostgreSQL (PGlite).
 */

let secretaria: Viewer;
let student: Viewer;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

let biSeq = 100;
const nextBi = () => `00${String(biSeq++).padStart(7, "0")}LA042`;

async function row(overrides: StudentRowInput = {}): Promise<StudentRegistration> {
  const ctx = await getRegistrationContext(secretaria);
  const r = validateStudentRow(
    {
      nome: "Lourenço Manuel Tchiyevo",
      bi: nextBi(),
      data_nascimento: "15/03/2006",
      genero: "M",
      telefone: "923 456 789",
      provincia: "Huíla",
      municipio: "Lubango",
      curso: "EI",
      ano: "2",
      turma: "EI2-M1",
      ano_ingresso: "2025",
      ...overrides,
    },
    ctx,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.data;
}

const activation = (number: string, bi: string, code: string, password = "kwanza-lubango-7") => ({
  identifier: number,
  biNumber: bi,
  code,
  password,
  passwordConfirm: password,
});

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
});

describe("registering a student", () => {
  it("creates the account without a password, the enrollments and the fees", async () => {
    const data = await row();
    const [r] = await registerStudents(secretaria, [data], { generateFees: true });

    expect(r.studentNumber).toMatch(/^2025\d{4}$/);
    expect(r.email).toMatch(/^lourenco\.tchiyevo\d*@unipalanca\.test$/);
    expect(r.activationCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(r.classCode).toBe("EI2-M1");
    expect(r.disciplinesEnrolled).toBeGreaterThan(0);
    expect(r.invoicesCreated).toBeGreaterThan(1); // matrícula + remaining propinas

    const detail = await getStudentForSecretaria(secretaria, r.studentId);
    expect(detail?.activated).toBe(false);
    expect(detail?.user).not.toHaveProperty("passwordHash");
    expect(detail?.registeredByName).toBe(secretaria.fullName);

    // Only the hash of the code is stored.
    const db = await getDb();
    const stored = await db.select().from(schema.accountActivations).where(eq(schema.accountActivations.userId, detail!.user.id));
    expect(JSON.stringify(stored)).not.toContain(r.activationCode);
  });

  it("gives namesakes distinct institutional emails and student numbers", async () => {
    const [a, b] = await registerStudents(secretaria, [await row({ nome: "Ana Paula Cassoma" }), await row({ nome: "Ana Cassoma" })], {
      generateFees: false,
    });
    expect(a.email).not.toBe(b.email);
    expect(b.email).toMatch(/^ana\.cassoma2@/);
    expect(a.studentNumber).not.toBe(b.studentNumber);
    expect(a.invoicesCreated).toBe(0);
  });

  it("refuses a BI that is already registered", async () => {
    const data = await row();
    await registerStudents(secretaria, [data], { generateFees: false });
    await expect(registerStudents(secretaria, [{ ...data, fullName: "Outra Pessoa" }], { generateFees: false })).rejects.toThrow(
      RegistrationError,
    );
  });

  it("saves all rows or none", async () => {
    const good = await row();
    const bad = { ...(await row()), classGroupId: "00000000-0000-0000-0000-000000000000" };
    await expect(registerStudents(secretaria, [good, bad], { generateFees: true })).rejects.toThrow(/Turma inválida/);
    const found = await listStudents(secretaria, { q: good.biNumber });
    expect(found.rows).toHaveLength(0);
    expect(found.total).toBe(0);
  });

  it("is only available to the Secretaria", async () => {
    await expect(registerStudents(student, [await row()], { generateFees: false })).rejects.toThrow(/secretaria/);
    await expect(listStudents(student)).rejects.toThrow(RegistrationError);
  });
});

describe("spreadsheet import preview", () => {
  it("flags invalid rows, existing BIs and repeats within the file", async () => {
    const existing = await row();
    await registerStudents(secretaria, [existing], { generateFees: false });
    const fresh = nextBi();
    const header = csvTemplate().split("\r\n")[0];
    const line = (bi: string, name = "Maria Teresa Lussinga") =>
      `${name};${bi};01/02/2005;F;912 345 678;;Luanda;Viana;;;EI;2;EI2-M1;regular;2025;`;
    const csv = [header, line(fresh), line(fresh, "Joana Lussinga"), line(existing.biNumber), line("123")].join("\n");

    const preview = await previewImport(secretaria, csv);
    expect(preview.missing).toEqual([]);
    expect(preview.rows.map((r) => r.line)).toEqual([2, 3, 4, 5]);
    expect(preview.validCount).toBe(1);
    expect(preview.rows[1].errors?.bi).toMatch(/repetido no ficheiro/);
    expect(preview.rows[2].errors?.bi).toMatch(/Já existe/);
    expect(preview.rows[3].errors?.bi).toMatch(/BI inválido/);
  });
});

describe("account activation", () => {
  it("sets the password with the right BI and code, once", async () => {
    const data = await row();
    const [r] = await registerStudents(secretaria, [data], { generateFees: false });

    const wrongBi = await activateAccount("palanca", activation(r.studentNumber, nextBi(), r.activationCode));
    expect(wrongBi).toEqual({ ok: false, error: expect.stringMatching(/não correspondem/), guess: true });

    const ok = await activateAccount("palanca", activation(r.studentNumber, data.biNumber.toLowerCase(), r.activationCode.replace("-", "")));
    expect(ok.ok).toBe(true);

    const db = await getDb();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, r.email));
    expect(await verifyPassword("kwanza-lubango-7", u.passwordHash!)).toBe(true);

    const again = await activateAccount("palanca", activation(r.email, data.biNumber, r.activationCode));
    expect(again).toEqual({ ok: false, error: expect.stringMatching(/expirou ou já foi usado/) });
  });

  it("rejects weak passwords and other universities", async () => {
    const data = await row();
    const [r] = await registerStudents(secretaria, [data], { generateFees: false });
    expect((await activateAccount("palanca", activation(r.studentNumber, data.biNumber, r.activationCode, "curta"))).ok).toBe(false);
    expect((await activateAccount("palanca", activation(r.studentNumber, data.biNumber, r.activationCode, data.biNumber))).ok).toBe(false);
    expect((await activateAccount("outra", activation(r.studentNumber, data.biNumber, r.activationCode))).ok).toBe(false);
  });

  it("locks the code after five wrong attempts", async () => {
    const data = await row();
    const [r] = await registerStudents(secretaria, [data], { generateFees: false });
    for (let i = 0; i < 5; i++) {
      await activateAccount("palanca", activation(r.studentNumber, data.biNumber, "AAAA-AAAA"));
    }
    const locked = await activateAccount("palanca", activation(r.studentNumber, data.biNumber, r.activationCode));
    expect(locked).toEqual({ ok: false, error: expect.stringMatching(/bloqueado/) });
  });

  it("a new code replaces the previous one", async () => {
    const data = await row();
    const [r] = await registerStudents(secretaria, [data], { generateFees: false });
    const fresh = await reissueActivation(secretaria, r.studentId);
    const old = await activateAccount("palanca", activation(r.studentNumber, data.biNumber, r.activationCode));
    expect(old.ok).toBe(false);
    const ok = await activateAccount("palanca", activation(r.studentNumber, data.biNumber, fresh.code));
    expect(ok.ok).toBe(true);

    const db = await getDb();
    const codes = await db
      .select()
      .from(schema.accountActivations)
      .where(eq(schema.accountActivations.userId, ok.ok ? ok.userId : ""));
    expect(codes.map((a) => [!!a.revokedAt, !!a.usedAt]).sort()).toEqual([
      [false, true], // the new code, used
      [true, false], // the first code, revoked
    ]);
    // The stale code counted as a wrong attempt against the live one.
    expect(codes.find((a) => a.usedAt)?.failedAttempts).toBe(1);
  });
});
