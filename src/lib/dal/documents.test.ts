import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { pastDue, workingDaysBetween } from "@/lib/documents";
import { actOnDocument, getIssuedDocument, listDocumentRequests, requestDocument } from "./documents";
import { checkVerificationCode } from "./verification";

/**
 * Document requests against the seeded demo university: the student asks,
 * the Secretaria prepares, issues or refuses, and the issued document checks
 * out publicly.
 */

let student: Viewer;
let otherStudent: Viewer;
let secretaria: Viewer;
let lecturer: Viewer;
let studentId: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

/** Nothing overdue: move the student's unpaid charges to a far due date. */
async function clearArrears(userId: string) {
  const db = await getDb();
  const [st] = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.userId, userId));
  await db
    .update(schema.invoices)
    .set({ dueDate: "2099-12-31" })
    .where(and(eq(schema.invoices.studentId, st.id), ne(schema.invoices.status, "paga")));
  return st.id;
}

async function latestRequest(kind: string) {
  const db = await getDb();
  const [d] = await db
    .select()
    .from(schema.academicDocuments)
    .where(and(eq(schema.academicDocuments.studentId, studentId), eq(schema.academicDocuments.kind, kind)))
    .orderBy(desc(schema.academicDocuments.requestedAt))
    .limit(1);
  return d;
}

beforeAll(async () => {
  // These tests follow the request steps; emolumentos are covered in document-fees.test.ts.
  const db0 = await getDb();
  await db0.execute(sql`update document_types set fee_cents = 0`);
  student = await viewerFor("estudante@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("docente@unipalanca.test");
  const db = await getDb();
  const [other] = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(and(eq(schema.users.role, "student"), ne(schema.users.email, "estudante@unipalanca.test")))
    .limit(1);
  otherStudent = await viewerFor(other.email);
});

describe("document requests", () => {
  it("refuses requests while propinas are overdue", async () => {
    // The demo student's November propina is overdue in the seed.
    await expect(requestDocument(student, "declaracao_frequencia", "")).rejects.toThrow(/pagamentos em atraso/);
    studentId = await clearArrears(student.userId);
  });

  it("takes one open request per kind, and only kinds on the list", async () => {
    await requestDocument(student, "declaracao_frequencia", "  abono de   família ");
    const d = await latestRequest("declaracao_frequencia");
    expect(d).toMatchObject({ status: "solicitado", purpose: "abono de família" });
    expect(d.title).toMatch(/^Declaração de frequência \d{4}\/\d{4}$/);

    await expect(requestDocument(student, "declaracao_frequencia", "")).rejects.toThrow(/Já tem um pedido/);
    await expect(requestDocument(student, "historico", "")).rejects.toThrow(/lista/);
    await expect(requestDocument(student, "passaporte", "")).rejects.toThrow(/lista/);
    await expect(requestDocument(secretaria, "declaracao_frequencia", "")).rejects.toThrow(/estudantes/);
  });

  it("shows requests only to the Secretaria, within its âmbito", async () => {
    await expect(listDocumentRequests(lecturer)).rejects.toThrow(/permissão/);
    const { rows, counts } = await listDocumentRequests(secretaria, "abertos");
    expect(rows.some((r) => r.studentNumber && r.kind === "declaracao_frequencia" && r.studentName === student.fullName)).toBe(true);
    expect(counts.abertos).toBeGreaterThanOrEqual(rows.length);
    // First come, first served.
    expect(rows.map((r) => r.requestedAt.getTime())).toEqual([...rows.map((r) => r.requestedAt.getTime())].sort((a, b) => a - b));

    const found = await listDocumentRequests(secretaria, "abertos", "edvania");
    expect(found.rows.every((r) => r.studentName === student.fullName)).toBe(true);

    const db = await getDb();
    const [elsewhere] = await db.insert(schema.faculties).values({ tenantId: secretaria.tenantId, code: "FDX", name: "Faculdade de Direito" }).returning();
    const scoped = { ...secretaria, scopeFacultyId: elsewhere.id };
    expect((await listDocumentRequests(scoped, "abertos")).rows).toHaveLength(0);
    const d = await latestRequest("declaracao_frequencia");
    await expect(actOnDocument(scoped, d.id, "iniciar", "solicitado")).rejects.toThrow(/âmbito/);
  });

  it("moves a request on only from the state the screen showed", async () => {
    const d = await latestRequest("declaracao_frequencia");
    await expect(actOnDocument(secretaria, d.id, "iniciar", "em_processamento")).rejects.toThrow(/mudou entretanto/);
    await expect(actOnDocument(secretaria, d.id, "levantar", "solicitado")).rejects.toThrow(/mudou entretanto/);
    await actOnDocument(secretaria, d.id, "iniciar", "solicitado");
    expect(await latestRequest("declaracao_frequencia")).toMatchObject({ status: "em_processamento", processedBy: secretaria.userId });
    await expect(actOnDocument(secretaria, d.id, "iniciar", "solicitado")).rejects.toThrow(/mudou entretanto/);
  });

  it("issues it with frozen content and a verification code; the student is told and anyone can check it", async () => {
    const d = await latestRequest("declaracao_frequencia");
    expect(await getIssuedDocument(student, d.id)).toBeNull(); // not issued yet
    await actOnDocument(secretaria, d.id, "emitir", "em_processamento");

    const issued = await latestRequest("declaracao_frequencia");
    expect(issued).toMatchObject({ status: "disponivel", issuedBy: secretaria.userId });
    expect(issued.verificationCode).toMatch(/^[0-9A-F]{16}$/);
    expect(issued.content).toMatchObject({
      student: { fullName: student.fullName },
      purpose: "abono de família",
      issuedBy: secretaria.fullName,
    });

    const mine = await getIssuedDocument(student, d.id);
    expect(mine?.content.student.fullName).toBe(student.fullName);
    expect(await getIssuedDocument(otherStudent, d.id)).toBeNull();
    expect(await getIssuedDocument(lecturer, d.id)).toBeNull();
    expect(await getIssuedDocument(secretaria, d.id)).not.toBeNull();

    const db = await getDb();
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, student.userId));
    expect(notes.some((n) => n.kind === "documentos" && n.title.includes("pronto"))).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, d.id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["documento.pedido", "documento.iniciar", "documento.emitir"]));

    const check = await checkVerificationCode(issued.verificationCode!, "192.0.2.77");
    expect(check.result).toBe("document");
    if (check.result === "document") {
      expect(check.document.title).toBe(issued.title);
      expect(check.document.holder).not.toBe(student.fullName); // masked
    }

    // Collected at the counter; a new request for the same kind is possible again.
    await actOnDocument(secretaria, d.id, "levantar", "disponivel");
    expect(await latestRequest("declaracao_frequencia")).toMatchObject({ status: "levantado", collectedBy: secretaria.userId });
    await requestDocument(student, "declaracao_frequencia", "");
  });

  it("refuses with an explanation the student sees", async () => {
    const d = await latestRequest("declaracao_frequencia");
    await expect(actOnDocument(secretaria, d.id, "recusar", "solicitado", " ")).rejects.toThrow(/Explique/);
    await actOnDocument(secretaria, d.id, "recusar", "solicitado", "Já levantou uma declaração igual esta semana.");
    expect(await latestRequest("declaracao_frequencia")).toMatchObject({
      status: "recusado",
      rejectionReason: "Já levantou uma declaração igual esta semana.",
    });
    expect(await getIssuedDocument(student, d.id)).toBeNull();
  });

  it("lists only passed disciplines on a certificado de notas", async () => {
    const db = await getDb();
    // The seed has the demo student's certificate in preparation.
    const [cert] = await db
      .select()
      .from(schema.academicDocuments)
      .where(and(eq(schema.academicDocuments.studentId, studentId), eq(schema.academicDocuments.kind, "certificado_notas")));
    await actOnDocument(secretaria, cert.id, "emitir", cert.status);
    const doc = await getIssuedDocument(student, cert.id);
    const grades = doc!.content.grades!;
    expect(grades.length).toBeGreaterThan(0);
    expect(grades.every((g) => g.result === "aprovado" || g.result === "dispensado")).toBe(true);
    expect(grades.some((g) => g.code === "EI106")).toBe(false); // Estatística: reprovado in the seed
    expect(doc!.content.average).toBeGreaterThan(10);
    expect(doc!.content.credits).toBe(grades.reduce((n, g) => n + g.credits, 0));
  });

  it("annuls an issued document with a reason: its code checks as annulled, and the student may ask again", async () => {
    const db = await getDb();
    const [cert] = await db
      .select()
      .from(schema.academicDocuments)
      .where(and(eq(schema.academicDocuments.studentId, studentId), eq(schema.academicDocuments.kind, "certificado_notas")));
    expect(cert.status).toBe("disponivel");

    // Only the Secretaria, within its âmbito, with a reason, and only an issued document.
    await expect(actOnDocument(lecturer, cert.id, "anular", "disponivel", "Dados errados no certificado")).rejects.toThrow(/permissão/);
    await expect(actOnDocument(secretaria, cert.id, "anular", "disponivel", "  ")).rejects.toThrow(/Explique/);
    const [elsewhere] = await db.insert(schema.faculties).values({ tenantId: secretaria.tenantId, code: "FDY", name: "Faculdade de Letras" }).returning();
    await expect(actOnDocument({ ...secretaria, scopeFacultyId: elsewhere.id }, cert.id, "anular", "disponivel", "Dados errados")).rejects.toThrow(/âmbito/);
    const refused = await latestRequest("declaracao_frequencia");
    await expect(actOnDocument(secretaria, refused.id, "anular", "recusado", "Não foi emitido")).rejects.toThrow(/mudou entretanto/);

    await actOnDocument(secretaria, cert.id, "anular", "disponivel", "Emitido antes da publicação da pauta de recurso.");
    const [annulled] = await db.select().from(schema.academicDocuments).where(eq(schema.academicDocuments.id, cert.id));
    expect(annulled).toMatchObject({
      status: "anulado",
      annulledBy: secretaria.userId,
      annulmentReason: "Emitido antes da publicação da pauta de recurso.",
      verificationCode: cert.verificationCode,
    });
    await expect(actOnDocument(secretaria, cert.id, "anular", "disponivel", "Outra vez")).rejects.toThrow(/mudou entretanto/);

    // Anyone checking the code is told it was annulled, but not why.
    const check = await checkVerificationCode(cert.verificationCode!, "192.0.2.78");
    expect(check.result).toBe("document");
    if (check.result === "document") {
      expect(check.document).toMatchObject({ valid: false, annulledAt: annulled.annulledAt });
      expect(JSON.stringify(check.document)).not.toContain("recurso");
    }

    // The student is told, still sees the copy marked as annulled, and may ask for a new one.
    const copy = await getIssuedDocument(student, cert.id);
    expect(copy?.annulled).toEqual({ at: annulled.annulledAt, reason: "Emitido antes da publicação da pauta de recurso." });
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, student.userId));
    expect(notes.some((n) => n.title === `${cert.title}: anulado` && n.body?.includes("Pode pedir um novo"))).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, cert.id));
    expect(audit.map((a) => a.action)).toContain("documento.anular");
    expect((await listDocumentRequests(secretaria, "concluidos")).rows.some((r) => r.id === cert.id)).toBe(true);
    await requestDocument(student, "certificado_notas", "");
  });
});

describe("indicative time", () => {
  it("counts working days only", () => {
    expect(workingDaysBetween("2026-12-04", "2026-12-07")).toBe(1); // Friday → Monday
    expect(workingDaysBetween("2026-12-01", "2026-12-04")).toBe(3);
    expect(pastDue(3, new Date("2026-12-01T09:00:00+01:00"), new Date("2026-12-04T09:00:00+01:00"))).toBe(false);
    expect(pastDue(3, new Date("2026-12-01T09:00:00+01:00"), new Date("2026-12-07T09:00:00+01:00"))).toBe(true);
  });
});
