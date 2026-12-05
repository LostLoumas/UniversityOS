import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  bodyError,
  codeFor,
  DEFAULT_DOCUMENT_TYPES,
  fillBody,
  MAX_DOCUMENT_TYPES,
  parseDocumentType,
  printedAs,
  purposeLead,
  type DocumentContent,
} from "@/lib/documents";
import { actOnDocument, getIssuedDocument, getRequestableDocuments, requestDocument } from "./documents";
import {
  deleteDocumentType,
  documentTypesOf,
  listDocumentTypes,
  moveDocumentType,
  saveDocumentType,
  setDocumentTypeRequestable,
} from "./document-types";

/**
 * Document kinds kept by the administrator, against the seeded demo
 * university: the rules for a kind as typed, a kind with the university's own
 * text from creation to the issued document, and what can't change once a
 * kind has been asked for.
 */

let admin: Viewer;
let secretaria: Viewer;
let student: Viewer;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const content: Pick<DocumentContent, "student" | "institution" | "academicYear"> = {
  institution: { name: "Universidade Palanca", shortName: "UniPalanca", nif: null, address: null, municipality: null, province: null },
  student: {
    fullName: "Edvânia Manuel Sebastião",
    studentNumber: "20250147",
    biNumber: null,
    course: "Engenharia Informática",
    degree: "Licenciatura",
    faculty: "Faculdade de Engenharia",
    yearOfStudy: 2,
    classCode: "EI2-M1",
    regime: "pos_laboral",
  },
  academicYear: "2026/2027",
};

const TEXT = "Declara-se que {nome}, estudante n.º {numero}, frequenta o {ano} ano de {curso} ({regime}), turma {turma}, BI {bi}.";

const input = (over: Partial<Record<"label" | "hint" | "days" | "fee" | "model" | "body", string>> = {}) => ({
  label: "Declaração para estágio",
  hint: "Para apresentar à empresa onde vai estagiar.",
  days: "4",
  fee: "",
  model: "texto",
  body: TEXT,
  ...over,
});

beforeAll(async () => {
  admin = await viewerFor("admin@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  // Nothing overdue, so the student may ask.
  const db = await getDb();
  const [st] = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.userId, student.userId));
  await db
    .update(schema.invoices)
    .set({ dueDate: "2099-12-31" })
    .where(and(eq(schema.invoices.studentId, st.id), ne(schema.invoices.status, "paga")));
});

describe("a kind as typed", () => {
  it("checks the text's fields: known ones, in pairs of braces, naming the student", () => {
    expect(bodyError(TEXT)).toBeNull();
    expect(bodyError("Curto {nome}")).toMatch(/30 caracteres/);
    expect(bodyError(`${TEXT} Nota: {media}.`)).toBe("Campo desconhecido: {media}. Use só os campos da lista.");
    expect(bodyError(`${TEXT} Fim {curso.`)).toMatch(/chaveta sem par/);
    expect(bodyError("Declara-se que o estudante n.º {numero} está matriculado.")).toMatch(/inclua \{nome\}/);
  });

  it("fills the text with the student's data, a dash for what the record lacks", () => {
    expect(fillBody(TEXT, content)).toBe(
      "Declara-se que Edvânia Manuel Sebastião, estudante n.º 20250147, frequenta o 2.º ano de Engenharia Informática (pós-laboral), turma EI2-M1, BI —.",
    );
  });

  it("parses the form: fee in kwanzas, days in range, paragraphs kept, text only for 'texto'", () => {
    const ok = parseDocumentType(input({ fee: "1 500,00", body: `  ${TEXT}  \r\n\r\n\r\n  Segundo   parágrafo de {nome}.  ` }));
    expect(ok).toEqual({
      value: {
        label: "Declaração para estágio",
        hint: "Para apresentar à empresa onde vai estagiar.",
        days: 4,
        feeCents: 150_000,
        model: "texto",
        body: `${TEXT}\n\nSegundo parágrafo de {nome}.`,
      },
    });
    expect(parseDocumentType(input({ model: "matricula" }))).toMatchObject({ value: { model: "matricula", body: null, feeCents: 0 } });
    const bad = parseDocumentType({ label: "Doc", hint: "curta", days: "0", fee: "-1", model: "passaporte", body: "" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["days", "fee", "hint", "label", "model"]);
    expect(parseDocumentType(input({ days: "61" }))).toMatchObject({ errors: { days: "De 1 a 60 dias úteis." } });
    expect(parseDocumentType(input({ body: "" }))).toMatchObject({ errors: { body: expect.stringMatching(/texto/) } });
  });

  it("makes a code from the label, unique, and words the purpose line by the name", () => {
    expect(codeFor("Declaração para Bolsa (INAGBE)", [])).toBe("declaracao_para_bolsa_inagbe");
    expect(codeFor("Declaração de matrícula", ["declaracao_de_matricula", "declaracao_de_matricula_2"])).toBe("declaracao_de_matricula_3");
    expect(purposeLead("Declaração para estágio")).toBe("Esta declaração");
    expect(purposeLead("Certificado de notas")).toBe("Este certificado");
    expect(purposeLead("Certidão de conclusão")).toBe("Esta certidão");
    expect(purposeLead("Atestado de frequência")).toBe("Este atestado");
    expect(purposeLead("Plano curricular autenticado")).toBe("Este documento");
  });

  it("prints a document issued before kinds could change as the default kind it was", () => {
    const old = { ...content, purpose: null, issuedBy: "Secretaria" } as DocumentContent;
    expect(printedAs("certificado_notas", "Certificado de notas", old)).toEqual({ label: "Certificado de notas", model: "notas", body: null });
    expect(printedAs("declaracao_matricula", "Declaração de matrícula 2026/2027", old)).toMatchObject({ model: "matricula" });
    const now = { ...old, document: { label: "Declaração para estágio", model: "texto" as const, body: "Texto." } };
    expect(printedAs("declaracao_para_estagio", "x", now)).toEqual({ label: "Declaração para estágio", model: "texto", body: "Texto." });
  });
});

describe("the administrator's kinds", () => {
  let id: string;

  it("starts with the four defaults and the demo's own kind, in order, the histórico retired", async () => {
    const types = await listDocumentTypes(admin);
    expect(types.map((t) => t.code)).toEqual([...DEFAULT_DOCUMENT_TYPES.map((d) => d.code), "declaracao_bolsa"]);
    expect(types.find((t) => t.code === "historico")!.requestable).toBe(false);
    expect(types.find((t) => t.code === "certificado_notas")!.feeCents).toBe(500_000);
    await expect(listDocumentTypes(secretaria)).rejects.toThrow(/permissão/);
  });

  it("creates a kind with its own text, which students may ask for at once", async () => {
    await expect(saveDocumentType(secretaria, input())).rejects.toThrow(/permissão/);
    await expect(saveDocumentType(admin, input({ label: "declaração de MATRÍCULA" }))).rejects.toMatchObject({
      fieldErrors: { label: "Já há um documento com este nome." },
    });
    await expect(saveDocumentType(admin, input({ body: `${TEXT} {media}` }))).rejects.toMatchObject({ fieldErrors: { body: expect.stringMatching(/media/) } });

    id = (await saveDocumentType(admin, input({ fee: "1000" }))).id;
    const types = await listDocumentTypes(admin);
    expect(types.at(-1)).toMatchObject({ id, code: "declaracao_para_estagio", feeCents: 100_000, requestable: true, requests: 0 });
    expect((await getRequestableDocuments(student)).map((k) => k.code)).toContain("declaracao_para_estagio");

    const db = await getDb();
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(log).toMatchObject({ action: "documento.tipo_criado", actorUserId: admin.userId });
    expect(log.summary).toContain("Declaração para estágio");
  });

  it("issues it with the text filled in and frozen: a later edit doesn't change it", async () => {
    // Free, to go straight to issuing; the fee path is covered in document-fees.test.ts.
    expect((await saveDocumentType(admin, { ...input(), id })).changed).toEqual(["feeCents"]);
    const r = await requestDocument(student, "declaracao_para_estagio", "estágio curricular");
    const db = await getDb();
    const [doc] = await db.select().from(schema.academicDocuments).where(eq(schema.academicDocuments.id, r.id));
    expect(doc.title).toMatch(/^Declaração para estágio \d{4}\/\d{4}$/);
    await actOnDocument(secretaria, r.id, "emitir", "solicitado");

    const issued = (await getIssuedDocument(student, r.id))!;
    expect(issued.content.document).toEqual({
      label: "Declaração para estágio",
      model: "texto",
      body: expect.stringMatching(new RegExp(`^Declara-se que ${student.fullName}, estudante n\\.º \\d+, frequenta o \\d\\.º ano de `)),
    });
    expect(issued.content.document!.body).not.toMatch(/[{}]/);

    await saveDocumentType(admin, { ...input({ label: "Declaração para estágio curricular", body: `${TEXT} Outro texto.` }), id });
    const again = (await getIssuedDocument(student, r.id))!;
    expect(again.content.document).toEqual(issued.content.document);
  });

  it("once asked for, its model can't change and it can't be deleted, only retired", async () => {
    await expect(saveDocumentType(admin, { ...input({ label: "Declaração para estágio curricular", model: "matricula" }), id })).rejects.toMatchObject({
      fieldErrors: { model: expect.stringMatching(/já foi pedido/) },
    });
    await expect(deleteDocumentType(admin, id)).rejects.toThrow(/retire-o/);
    expect((await listDocumentTypes(admin)).find((t) => t.id === id)).toMatchObject({ requests: 1, open: 0 });

    await setDocumentTypeRequestable(admin, id, false);
    expect((await getRequestableDocuments(student)).map((k) => k.code)).not.toContain("declaracao_para_estagio");
    await expect(requestDocument(student, "declaracao_para_estagio", "")).rejects.toThrow(/lista/);
    await setDocumentTypeRequestable(admin, id, true);
    expect((await getRequestableDocuments(student)).map((k) => k.code)).toContain("declaracao_para_estagio");

    const db = await getDb();
    const actions = (await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.entityId, id)).orderBy(desc(schema.auditLog.createdAt))).map(
      (a) => a.action,
    );
    expect(actions).toEqual(expect.arrayContaining(["documento.tipo_alterado", "documento.tipo_retirado", "documento.tipo_reposto"]));
  });

  it("a retired kind's open requests still go ahead", async () => {
    const r = await requestDocument(student, "declaracao_para_estagio", "");
    await setDocumentTypeRequestable(admin, id, false);
    await actOnDocument(secretaria, r.id, "emitir", "solicitado");
    expect((await getIssuedDocument(student, r.id))!.content.document!.label).toBe("Declaração para estágio curricular");
  });

  it("deletes a kind nobody asked for, changes its model freely before, and keeps the order", async () => {
    const draft = (await saveDocumentType(admin, input({ label: "Atestado de conduta", model: "frequencia", body: "" }))).id;
    expect((await saveDocumentType(admin, { ...input({ label: "Atestado de conduta", body: TEXT }), id: draft })).changed).toEqual(["model", "body"]);

    const db = await getDb();
    const order = async () => (await documentTypesOf(db, admin.tenantId)).map((t) => t.id);
    const before = await order();
    await moveDocumentType(admin, draft, "up");
    const after = await order();
    expect(after.indexOf(draft)).toBe(before.indexOf(draft) - 1);
    await moveDocumentType(admin, before[0], "up"); // already first: nothing moves
    expect(await order()).toEqual(after);

    await deleteDocumentType(admin, draft);
    expect(await order()).not.toContain(draft);
  });

  it(`keeps at most ${MAX_DOCUMENT_TYPES} kinds`, async () => {
    const db = await getDb();
    const have = (await documentTypesOf(db, admin.tenantId)).length;
    for (let i = have; i < MAX_DOCUMENT_TYPES; i++) await saveDocumentType(admin, input({ label: `Declaração n.º ${i}`, model: "matricula" }));
    await expect(saveDocumentType(admin, input({ label: "Mais uma declaração", model: "matricula" }))).rejects.toThrow(/já tem 20/i);
  });
});
