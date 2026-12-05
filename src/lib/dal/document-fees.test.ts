import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays } from "@/lib/attendance";
import { feeState } from "@/lib/documents";
import { todayInLuanda } from "@/lib/locale";
import { actOnDocument, getDocumentRequest, getRequestableDocuments, getMyDocuments, listDocumentRequests, requestDocument } from "./documents";
import { cancelInvoice, recordPayment } from "./finance";
import { getFinance } from "./student";
import { listDocumentTypes, saveDocumentType } from "./document-types";

/**
 * Emolumentos on document requests, against the seeded demo university, which
 * charges 1 500 Kz for a declaration and 5 000 Kz for the certificate.
 * The request creates the charge; the Secretaria issues once it is paid (or
 * the Tesouraria waived it); a refusal takes an unpaid charge with it; an
 * annulment by the Secretaria's mistake makes the replacement free.
 */

let student: Viewer;
let secretaria: Viewer;
let tesouraria: Viewer;
let admin: Viewer;
let studentId: string;
let studentUserId: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

async function invoiceOf(documentId: string) {
  const db = await getDb();
  const [row] = await db
    .select({ invoice: schema.invoices })
    .from(schema.academicDocuments)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.academicDocuments.invoiceId))
    .where(eq(schema.academicDocuments.id, documentId));
  return row?.invoice ?? null;
}

async function docRow(id: string) {
  const db = await getDb();
  const [d] = await db.select().from(schema.academicDocuments).where(eq(schema.academicDocuments.id, id));
  return d;
}

const priceOf = async (code: string) => {
  const k = (await getRequestableDocuments(student)).find((d) => d.code === code)!;
  return { feeCents: k.feeCents, freeReplacement: k.freeReplacement };
};

const pay = (invoiceId: string, amountCents: number) =>
  recordPayment(tesouraria, { invoiceId, amountCents, method: "numerario", requestKey: crypto.randomUUID() });

beforeAll(async () => {
  student = await viewerFor("estudante@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  tesouraria = await viewerFor("tesouraria@unipalanca.test");
  admin = await viewerFor("admin@unipalanca.test");
  const db = await getDb();
  const [st] = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.userId, student.userId));
  studentId = st.id;
  studentUserId = student.userId;
  // Nothing overdue, so the student may ask.
  await db
    .update(schema.invoices)
    .set({ dueDate: "2099-12-31" })
    .where(and(eq(schema.invoices.studentId, studentId), ne(schema.invoices.status, "paga")));
});

describe("document fees", () => {
  it("says where a request's fee stands", () => {
    expect(feeState({ amountCents: null, status: null, paidCents: 0 })).toBe("sem_custo");
    expect(feeState({ amountCents: 150_000, status: "parcial", paidCents: 50_000 })).toBe("por_pagar");
    expect(feeState({ amountCents: 150_000, status: "paga", paidCents: 150_000 })).toBe("pago");
    expect(feeState({ amountCents: 150_000, status: "anulada", paidCents: 0 })).toBe("anulada");
  });

  it("charges the emolumento when the student asks, payable within a week", async () => {
    expect((await priceOf("declaracao_matricula"))).toEqual({ feeCents: 150_000, freeReplacement: false });
    const r = await requestDocument(student, "declaracao_matricula", "bolsa");
    expect(r.feeCents).toBe(150_000);
    const invoice = (await invoiceOf(r.id))!;
    expect(invoice).toMatchObject({
      kind: "emolumento",
      amountCents: 150_000,
      status: "pendente",
      dueDate: addDays(todayInLuanda(), 7),
      reference: r.reference,
      studentId,
    });
    expect(invoice.description).toMatch(/^Emolumento — Declaração de matrícula/);
    expect(invoice.reference).toMatch(/^D\d+[0-9A-F]{6}$/);
    expect(invoice.academicYearId).not.toBeNull();

    // The student sees it among the charges and on the request.
    expect((await getFinance(student)).open.some((i) => i.id === invoice.id)).toBe(true);
    const mine = (await getMyDocuments(student)).find((d) => d.id === r.id)!;
    expect(mine).toMatchObject({ fee: "por_pagar", feeCents: 150_000, feeReference: invoice.reference });
  });

  it("a refused request takes its unpaid emolumento with it", async () => {
    const db = await getDb();
    const [d] = await db
      .select({ id: schema.academicDocuments.id })
      .from(schema.academicDocuments)
      .where(and(eq(schema.academicDocuments.studentId, studentId), eq(schema.academicDocuments.kind, "declaracao_matricula"), eq(schema.academicDocuments.status, "solicitado")));
    await actOnDocument(secretaria, d.id, "recusar", "solicitado", "Já levantou uma declaração igual esta semana.");
    const invoice = (await invoiceOf(d.id))!;
    expect(invoice.status).toBe("anulada");
    expect(invoice.cancellationReason).toContain("Pedido de documento recusado");
    expect((await getFinance(student)).open.some((i) => i.id === invoice.id)).toBe(false);
    const [notice] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, studentUserId), eq(schema.notifications.title, `${(await docRow(d.id)).title}: pedido recusado`)));
    expect(notice.body).toContain("O emolumento foi anulado");
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "factura.anulada"), eq(schema.auditLog.entityId, invoice.id)));
    expect(log).toBeTruthy();
  });

  it("is issued only once paid in full; preparing it may start before", async () => {
    const r = await requestDocument(student, "declaracao_matricula", "");
    const invoice = (await invoiceOf(r.id))!;
    await actOnDocument(secretaria, r.id, "iniciar", "solicitado");
    expect((await listDocumentRequests(secretaria)).rows.find((x) => x.id === r.id)?.fee).toBe("por_pagar");
    await expect(actOnDocument(secretaria, r.id, "emitir", "em_processamento")).rejects.toThrow(/emolumento ainda não está pago \(1\s500,00\sKz em falta/);

    await pay(invoice.id, 50_000);
    await expect(actOnDocument(secretaria, r.id, "emitir", "em_processamento")).rejects.toThrow(/1\s000,00\sKz em falta/);
    await pay(invoice.id, 100_000);
    expect((await getDocumentRequest(secretaria, r.id)).payment).toMatchObject({ fee: "pago", amountCents: 150_000, paidCents: 150_000 });
    await actOnDocument(secretaria, r.id, "emitir", "em_processamento");
    expect((await docRow(r.id)).status).toBe("disponivel");
    expect((await getMyDocuments(student)).find((d) => d.id === r.id)?.fee).toBe("pago");
  });

  it("an annulment by the Secretaria's mistake makes the next one free, once", async () => {
    const db = await getDb();
    const [issued] = await db
      .select({ id: schema.academicDocuments.id })
      .from(schema.academicDocuments)
      .where(and(eq(schema.academicDocuments.studentId, studentId), eq(schema.academicDocuments.kind, "declaracao_matricula"), eq(schema.academicDocuments.status, "disponivel")));
    await actOnDocument(secretaria, issued.id, "anular", "disponivel", "Emitida com o curso errado.", { freeReplacement: true });
    expect((await docRow(issued.id)).freeReplacement).toBe(true);
    expect((await priceOf("declaracao_matricula"))).toEqual({ feeCents: 0, freeReplacement: true });

    const free = await requestDocument(student, "declaracao_matricula", "");
    expect(free).toMatchObject({ feeCents: 0, reference: null });
    expect(await docRow(free.id)).toMatchObject({ invoiceId: null, replacesId: issued.id });
    expect((await getMyDocuments(student)).find((d) => d.id === free.id)).toMatchObject({ fee: "sem_custo", replaces: issued.id });
    await actOnDocument(secretaria, free.id, "emitir", "solicitado");

    // Annulled again, this time not the Secretaria's mistake: the next one is charged.
    await actOnDocument(secretaria, free.id, "anular", "disponivel", "Pedido pelo estudante por engano.");
    expect((await priceOf("declaracao_matricula"))).toEqual({ feeCents: 150_000, freeReplacement: false });
    const charged = await requestDocument(student, "declaracao_matricula", "");
    expect(charged.feeCents).toBe(150_000);
    expect((await docRow(charged.id)).replacesId).toBeNull();

    // The first annulment's free replacement was used: it isn't offered again.
    await actOnDocument(secretaria, charged.id, "recusar", "solicitado", "Duplicado por engano.");
    expect((await priceOf("declaracao_matricula")).freeReplacement).toBe(false);
  });

  it("a charge the Tesouraria cancels waives the fee, and the document can be issued", async () => {
    const r = await requestDocument(student, "declaracao_matricula", "");
    const invoice = (await invoiceOf(r.id))!;
    await expect(actOnDocument(secretaria, r.id, "emitir", "solicitado")).rejects.toThrow(/não está pago/);
    await cancelInvoice(tesouraria, invoice.id, "Isenção concedida pela direcção.");
    expect((await getDocumentRequest(secretaria, r.id)).payment.fee).toBe("anulada");
    await actOnDocument(secretaria, r.id, "emitir", "solicitado");
    expect((await docRow(r.id)).status).toBe("disponivel");
  });

  it("refusing a paid request keeps the payment, and tells the student to see the Tesouraria", async () => {
    const db = await getDb();
    const r = await requestDocument(student, "declaracao_frequencia", "");
    const invoice = (await invoiceOf(r.id))!;
    await pay(invoice.id, 150_000);
    await actOnDocument(secretaria, r.id, "recusar", "solicitado", "A matrícula deste ano não está confirmada.");
    expect((await invoiceOf(r.id))!.status).toBe("paga");
    const [notice] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, studentUserId), eq(schema.notifications.title, `${(await docRow(r.id)).title}: pedido recusado`)));
    expect(notice.body).toContain("Dirija-se à Tesouraria");
  });

  it("an unpaid emolumento past its date stops new requests", async () => {
    const db = await getDb();
    const r = await requestDocument(student, "declaracao_frequencia", "");
    const invoice = (await invoiceOf(r.id))!;
    await db.update(schema.invoices).set({ dueDate: "2026-01-02" }).where(eq(schema.invoices.id, invoice.id));
    // The declaração de matrícula is issued, so a new one could be asked for: refused while the fee is overdue.
    await expect(requestDocument(student, "declaracao_matricula", "")).rejects.toThrow(/pagamentos em atraso/);
    await pay(invoice.id, 150_000);
    expect((await requestDocument(student, "declaracao_matricula", "")).feeCents).toBe(150_000);
  });

  it("the administrator sets the fee on each kind; empty or 0 makes it free", async () => {
    const kind = (await listDocumentTypes(admin)).find((t) => t.code === "declaracao_bolsa")!;
    const fields = { label: kind.label, hint: kind.hint, days: String(kind.days), model: kind.model, body: kind.body ?? "" };
    await expect(saveDocumentType(admin, { ...fields, id: kind.id, fee: "-5" })).rejects.toMatchObject({ fieldErrors: { fee: expect.stringMatching(/kwanzas/) } });
    await expect(saveDocumentType(secretaria, { ...fields, id: kind.id, fee: "0" })).rejects.toThrow(/permissão/);

    expect((await saveDocumentType(admin, { ...fields, id: kind.id, fee: "2 000,00" })).changed).toEqual(["feeCents"]);
    expect(await priceOf("declaracao_bolsa")).toEqual({ feeCents: 200_000, freeReplacement: false });
    const r = await requestDocument(student, "declaracao_bolsa", "");
    expect((await invoiceOf(r.id))!.amountCents).toBe(200_000);

    // Free again: the request already made keeps its charge.
    expect((await saveDocumentType(admin, { ...fields, id: kind.id, fee: "" })).changed).toEqual(["feeCents"]);
    expect((await priceOf("declaracao_bolsa")).feeCents).toBe(0);
    expect((await invoiceOf(r.id))!.amountCents).toBe(200_000);
    expect((await saveDocumentType(admin, { ...fields, id: kind.id, fee: "0" })).changed).toEqual([]);
  });
});
