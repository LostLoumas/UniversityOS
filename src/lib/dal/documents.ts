import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import {
  averageOf,
  canTransition,
  cleanPurpose,
  DOCUMENT_FEE_DUE_DAYS,
  DOCUMENT_TRANSITIONS,
  feeState,
  fillBody,
  ISSUED_STATUSES,
  listsGrades,
  OPEN_STATUSES,
  type DocumentAction,
  type DocumentContent,
  type DocumentModel,
  type DocumentStatus,
} from "@/lib/documents";
import { isPassing } from "@/lib/grading";
import { addDays } from "@/lib/attendance";
import { fold, formatKz, todayInLuanda } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { courseInScope, isCourseInScope } from "./scope";
import { getFinance, getStudentProfile, publishedGradesOf } from "./student";
import { documentTypeByCode, documentTypesOf } from "./document-types";

/**
 * Document requests (pedidos de documentos)
 *
 * - Students ask for one of the university's kinds (`document_types`) open to
 *   requests, with an optional purpose; one
 *   open request per kind (unique index), none while propinas are overdue.
 * - The Secretaria (`documentos.emitir`, within its âmbito) takes the request
 *   in hand, issues it or refuses it with a reason, and records when the
 *   student collected it. Each step keeps who and when, goes to the activity
 *   log, and the student is told when it is ready or refused.
 * - Issuing freezes what the document says (`content`) and gives it a random
 *   verification code, which /verificar checks publicly.
 * - An issued document can be annulled, with a reason (wrong data, issued by
 *   mistake): its code then checks as annulled, the student is told and may
 *   ask for a new one. An annulment is final.
 * - Every state change is conditional on the state the screen showed, so two
 *   people acting at once can't both issue the same request.
 */

export class DocumentError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

function assertMayProcess(viewer: Viewer) {
  if (!can(viewer, "documentos.emitir")) throw new DocumentError("Sem permissão para tratar pedidos de documentos.");
}

/* ───────────────────────── Students ───────────────────────── */

export async function requestDocument(viewer: Viewer, kind: string, purposeInput: string | null, now = new Date()) {
  if (viewer.role !== "student") throw new DocumentError("Só os estudantes pedem documentos.");
  const db = await getDb();
  const type = kind ? await documentTypeByCode(db, viewer.tenantId, kind) : undefined;
  if (!type?.requestable) throw new DocumentError("Escolha um dos documentos da lista.");
  const k = type.code;
  const finance = await getFinance(viewer);
  if (finance.overdueTotal > 0) throw new DocumentError("Regularize as propinas e pagamentos em atraso para pedir novos documentos.");

  const profile = await getStudentProfile(viewer);
  const purpose = cleanPurpose(purposeInput);
  const year = profile.period?.academicYear;
  const title = listsGrades(type.model) ? type.label : `${type.label}${year ? ` ${year}` : ""}`;
  const { fee, replaces } = await feeFor(db, viewer.tenantId, profile.studentId, k, type.feeCents);
  try {
    return await db.transaction(async (tx) => {
      const id = randomUUID();
      let invoice: { id: string; reference: string } | null = null;
      if (fee > 0) {
        const [ay] = await tx
          .select({ id: s.academicYears.id })
          .from(s.academicYears)
          .where(and(eq(s.academicYears.tenantId, viewer.tenantId), eq(s.academicYears.isCurrent, true)));
        [invoice] = await tx
          .insert(s.invoices)
          .values({
            tenantId: viewer.tenantId,
            studentId: profile.studentId,
            academicYearId: ay?.id ?? null,
            kind: "emolumento",
            description: `Emolumento — ${title}`,
            // D + student number + the request's first hex digits: unique, and the Tesouraria can tell whose it is.
            reference: `D${profile.studentNumber}${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
            amountCents: fee,
            dueDate: addDays(todayInLuanda(now), DOCUMENT_FEE_DUE_DAYS),
          })
          .returning({ id: s.invoices.id, reference: s.invoices.reference });
      }
      await tx.insert(s.academicDocuments).values({
        id,
        tenantId: viewer.tenantId,
        studentId: profile.studentId,
        kind: k,
        title,
        purpose,
        status: "solicitado",
        invoiceId: invoice?.id ?? null,
        replacesId: replaces,
      });
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "documento.pedido",
          summary: `Pediu ${type.label.toLowerCase()}${purpose ? ` (${purpose})` : ""}${
            invoice ? `, com emolumento de ${formatKz(fee)} (${invoice.reference})` : replaces ? ", sem custo, para substituir um documento anulado" : ""
          }`,
          entityType: "documento",
          entityId: id,
          metadata: invoice ? { invoiceId: invoice.id, amountCents: fee } : undefined,
        },
        tx,
      );
      return { id, feeCents: invoice ? fee : 0, reference: invoice?.reference ?? null };
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new DocumentError(`Já tem um pedido de ${type.label.toLowerCase()} em curso. Aguarde que fique pronto.`);
    }
    throw e;
  }
}

/**
 * What asking for a kind costs this student now: the university's emolumento,
 * unless the last document of that kind was annulled by the Secretaria's
 * mistake and not yet replaced (then free, once).
 */
async function feeFor(db: DB, tenantId: string, studentId: string, kind: string, feeCents: number) {
  const replacement = alias(s.academicDocuments, "replacement");
  const [annulled] = await db
    .select({ id: s.academicDocuments.id })
    .from(s.academicDocuments)
    .leftJoin(replacement, eq(replacement.replacesId, s.academicDocuments.id))
    .where(
      and(
        eq(s.academicDocuments.tenantId, tenantId),
        eq(s.academicDocuments.studentId, studentId),
        eq(s.academicDocuments.kind, kind),
        eq(s.academicDocuments.status, "anulado"),
        eq(s.academicDocuments.freeReplacement, true),
        isNull(replacement.id),
      ),
    )
    .orderBy(desc(s.academicDocuments.annulledAt))
    .limit(1);
  if (annulled) return { fee: 0, replaces: annulled.id };
  return { fee: feeCents, replaces: null };
}

/**
 * The kinds the student may ask for, in the administrator's order, with what
 * each costs them now (free when it replaces one annulled by mistake).
 */
export async function getRequestableDocuments(viewer: Viewer) {
  const profile = await getStudentProfile(viewer);
  const db = await getDb();
  const types = await documentTypesOf(db, viewer.tenantId, "requestable");
  return await Promise.all(
    types.map(async (t) => {
      const { fee, replaces } = await feeFor(db, viewer.tenantId, profile.studentId, t.code, t.feeCents);
      return { code: t.code, label: t.label, hint: t.hint, days: t.days, feeCents: fee, freeReplacement: Boolean(replaces) };
    }),
  );
}

/** The emolumento of a request, joined from its charge: amount, reference, state. */
const feeColumns = {
  feeCents: s.invoices.amountCents,
  feeReference: s.invoices.reference,
  feeDueDate: s.invoices.dueDate,
  feeInvoiceStatus: s.invoices.status,
  // Written out in full: in a subquery an unqualified "invoice_id" would not mean this table's.
  feePaidCents: sql<number>`coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = "academic_documents"."invoice_id" and p.status = 'valida'), 0)::bigint`.mapWith(Number),
};

function withFee<T extends { feeCents: number | null; feeInvoiceStatus: string | null; feePaidCents: number }>(row: T) {
  return { ...row, fee: feeState({ amountCents: row.feeCents, status: row.feeInvoiceStatus, paidCents: row.feePaidCents }) };
}

/** The student's own requests, newest first. */
export async function getMyDocuments(viewer: Viewer) {
  const { studentId } = await getStudentProfile(viewer);
  const db = await getDb();
  return await db
    .select({
      id: s.academicDocuments.id,
      kind: s.academicDocuments.kind,
      title: s.academicDocuments.title,
      purpose: s.academicDocuments.purpose,
      status: s.academicDocuments.status,
      requestedAt: s.academicDocuments.requestedAt,
      processedAt: s.academicDocuments.processedAt,
      issuedAt: s.academicDocuments.issuedAt,
      collectedAt: s.academicDocuments.collectedAt,
      rejectedAt: s.academicDocuments.rejectedAt,
      rejectionReason: s.academicDocuments.rejectionReason,
      annulledAt: s.academicDocuments.annulledAt,
      annulmentReason: s.academicDocuments.annulmentReason,
      /** Issued through this module, so there is a digital copy to show. */
      hasCopy: sql<boolean>`${s.academicDocuments.verificationCode} is not null`,
      replaces: s.academicDocuments.replacesId,
      days: s.documentTypes.days,
      ...feeColumns,
    })
    .from(s.academicDocuments)
    .innerJoin(s.documentTypes, and(eq(s.documentTypes.tenantId, s.academicDocuments.tenantId), eq(s.documentTypes.code, s.academicDocuments.kind)))
    .leftJoin(s.invoices, eq(s.invoices.id, s.academicDocuments.invoiceId))
    .where(and(eq(s.academicDocuments.tenantId, viewer.tenantId), eq(s.academicDocuments.studentId, studentId)))
    .orderBy(desc(s.academicDocuments.requestedAt))
    .then((rows) => rows.map(withFee));
}

/* ───────────────────────── Secretaria ───────────────────────── */

export type DocumentQueue = "abertos" | "prontos" | "concluidos";

const QUEUE_STATUSES: Record<DocumentQueue, DocumentStatus[]> = {
  abertos: [...OPEN_STATUSES],
  prontos: ["disponivel"],
  concluidos: ["levantado", "recusado", "anulado"],
};

/** Requests in the viewer's âmbito: open ones oldest first (first come, first served), the rest newest first. */
export async function listDocumentRequests(viewer: Viewer, queue: DocumentQueue = "abertos", search = "") {
  assertMayProcess(viewer);
  const db = await getDb();
  const q = fold(search.trim());
  const rows = await db
    .select({
      id: s.academicDocuments.id,
      kind: s.academicDocuments.kind,
      title: s.academicDocuments.title,
      purpose: s.academicDocuments.purpose,
      status: s.academicDocuments.status,
      requestedAt: s.academicDocuments.requestedAt,
      processedAt: s.academicDocuments.processedAt,
      issuedAt: s.academicDocuments.issuedAt,
      collectedAt: s.academicDocuments.collectedAt,
      rejectedAt: s.academicDocuments.rejectedAt,
      studentName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      course: s.courses.name,
      days: s.documentTypes.days,
      ...feeColumns,
    })
    .from(s.academicDocuments)
    .innerJoin(s.documentTypes, and(eq(s.documentTypes.tenantId, s.academicDocuments.tenantId), eq(s.documentTypes.code, s.academicDocuments.kind)))
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.invoices, eq(s.invoices.id, s.academicDocuments.invoiceId))
    .where(
      and(
        eq(s.academicDocuments.tenantId, viewer.tenantId),
        inArray(s.academicDocuments.status, QUEUE_STATUSES[queue]),
        courseInScope(viewer, s.students.courseId),
      ),
    )
    .orderBy(queue === "abertos" ? asc(s.academicDocuments.requestedAt) : desc(s.academicDocuments.requestedAt));
  const counts = await db
    .select({ status: s.academicDocuments.status, n: sql<number>`count(*)::int` })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .where(and(eq(s.academicDocuments.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)))
    .groupBy(s.academicDocuments.status);
  const n = (st: DocumentStatus[]) => counts.filter((c) => st.includes(c.status)).reduce((a, c) => a + c.n, 0);
  const all = rows.map(withFee);
  const found = q ? all.filter((r) => fold(r.studentName).includes(q) || r.studentNumber.includes(q)) : all;
  return { rows: found.slice(0, 200), more: found.length > 200, counts: { abertos: n(QUEUE_STATUSES.abertos), prontos: n(QUEUE_STATUSES.prontos), concluidos: n(QUEUE_STATUSES.concluidos) } };
}

/** A request's emolumento: none, or its charge with what has been paid. */
async function requestFee(db: Pick<DB, "select">, invoiceId: string | null) {
  if (!invoiceId) return { fee: "sem_custo" as const, amountCents: null, paidCents: 0, reference: null, dueDate: null };
  const [row] = await db
    .select({ amountCents: s.invoices.amountCents, status: s.invoices.status, reference: s.invoices.reference, dueDate: s.invoices.dueDate })
    .from(s.invoices)
    .where(eq(s.invoices.id, invoiceId));
  const [{ paidCents }] = await db
    .select({ paidCents: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number) })
    .from(s.payments)
    .where(and(eq(s.payments.invoiceId, invoiceId), eq(s.payments.status, "valida")));
  return { fee: feeState({ ...row, paidCents }), amountCents: row.amountCents, paidCents, reference: row.reference, dueDate: row.dueDate };
}

async function loadRequest(db: DB, viewer: Viewer, id: string) {
  if (!UUID.test(id)) throw new DocumentError("Pedido não encontrado.");
  const [row] = await db
    .select({ doc: s.academicDocuments, courseId: s.students.courseId, studentUserId: s.students.userId })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .where(and(eq(s.academicDocuments.id, id), eq(s.academicDocuments.tenantId, viewer.tenantId)));
  if (!row) throw new DocumentError("Pedido não encontrado.");
  return row;
}

/** One request, for the Secretaria's page: the student, the steps taken and by whom. */
export async function getDocumentRequest(viewer: Viewer, id: string) {
  assertMayProcess(viewer);
  const db = await getDb();
  const { doc, courseId } = await loadRequest(db, viewer, id);
  if (!(await isCourseInScope(viewer, courseId, db))) throw new DocumentError("Este pedido está fora do seu âmbito.");

  const [student] = await db
    .select({
      fullName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      studentId: s.students.id,
      course: s.courses.name,
      yearOfStudy: s.students.currentYearOfStudy,
      classCode: s.classGroups.code,
      status: s.students.status,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(eq(s.students.id, doc.studentId));

  const actorIds = [doc.processedBy, doc.issuedBy, doc.collectedBy, doc.rejectedBy, doc.annulledBy].filter((x): x is string => !!x);
  const actors = actorIds.length
    ? new Map(
        (await db.select({ id: s.users.id, name: s.users.fullName }).from(s.users).where(inArray(s.users.id, actorIds))).map((u) => [
          u.id,
          u.name,
        ]),
      )
    : new Map<string, string>();
  const who = (id: string | null) => (id ? (actors.get(id) ?? null) : null);

  const type = (await documentTypeByCode(db, viewer.tenantId, doc.kind))!;
  // A kind with the university's own text: what it will say if issued now, for the Secretaria to read first.
  const preview =
    type.model === "texto" && OPEN_STATUSES.includes(doc.status)
      ? ((await buildContent(db, viewer.tenantId, doc.studentId, type, doc.purpose, viewer.fullName)).document?.body ?? null)
      : null;
  return {
    doc,
    type,
    preview,
    student,
    payment: await requestFee(db, doc.invoiceId),
    steps: {
      processed: doc.processedAt ? { at: doc.processedAt, by: who(doc.processedBy) } : null,
      issued: doc.issuedAt ? { at: doc.issuedAt, by: who(doc.issuedBy) } : null,
      collected: doc.collectedAt ? { at: doc.collectedAt, by: who(doc.collectedBy) } : null,
      rejected: doc.rejectedAt ? { at: doc.rejectedAt, by: who(doc.rejectedBy) } : null,
      annulled: doc.annulledAt ? { at: doc.annulledAt, by: who(doc.annulledBy) } : null,
    },
  };
}

/**
 * What the document will say, from the student's record as it stands now and
 * the kind as the administrator has it now: both are frozen in the issued
 * document. Exported for the demo seed.
 */
export async function buildContent(
  db: DB,
  tenantId: string,
  studentId: string,
  type: { label: string; model: DocumentModel; body: string | null },
  purpose: string | null,
  issuer: string,
) {
  const [row] = await db
    .select({
      institution: {
        name: s.institutions.name,
        shortName: s.institutions.shortName,
        nif: s.institutions.nif,
        address: s.institutions.address,
        municipality: s.institutions.municipality,
        province: s.institutions.province,
      },
      fullName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      biNumber: s.users.biNumber,
      course: s.courses.name,
      degree: s.courses.degree,
      faculty: s.faculties.name,
      yearOfStudy: s.students.currentYearOfStudy,
      classCode: s.classGroups.code,
      regime: s.students.regime,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.institutions, eq(s.institutions.id, s.students.tenantId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, tenantId)));
  const [year] = await db
    .select({ label: s.academicYears.label })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, tenantId), eq(s.academicYears.isCurrent, true)))
    .limit(1);

  const { institution, ...student } = row;
  const content: DocumentContent = {
    institution,
    student,
    academicYear: year?.label ?? null,
    purpose,
    issuedBy: issuer,
    document: { label: type.label, model: type.model },
  };
  if (type.model === "texto" && type.body) content.document!.body = fillBody(type.body, content);
  if (listsGrades(type.model)) {
    const all = await publishedGradesOf(db, tenantId, studentId);
    const concluded = all
      .filter((g) => type.model === "historico" || isPassing(g.result))
      .sort((a, b) => a.academicYearStart.localeCompare(b.academicYearStart) || a.semesterNumber - b.semesterNumber || a.discipline.localeCompare(b.discipline, "pt"));
    content.grades = concluded.map((g) => ({
      code: g.disciplineCode,
      discipline: g.discipline,
      credits: g.credits,
      yearOfStudy: g.yearOfStudy,
      semester: g.semesterLabel,
      academicYear: g.academicYear,
      final: g.final,
      result: g.result,
    }));
    content.average = averageOf(concluded.filter((g) => isPassing(g.result)).map((g) => g.final));
    content.credits = concluded.filter((g) => isPassing(g.result)).reduce((n, g) => n + g.credits, 0);
  }
  return content;
}

function actionSummary(action: DocumentAction, title: string, student: string, reason: string) {
  switch (action) {
    case "iniciar":
      return `Começou a preparar: ${title}, de ${student}`;
    case "emitir":
      return `Emitiu: ${title}, de ${student}`;
    case "levantar":
      return `Entregou: ${title}, a ${student}`;
    case "recusar":
      return `Recusou o pedido de ${title.toLowerCase()} de ${student}: ${reason}`;
    case "anular":
      return `Anulou: ${title}, de ${student}: ${reason}`;
  }
}

/**
 * Move a request on. `expected` is the state the screen showed: if someone
 * else moved it meanwhile, nothing changes and the person is told.
 */
export async function actOnDocument(
  viewer: Viewer,
  id: string,
  action: DocumentAction,
  expected: DocumentStatus,
  note = "",
  opts: { freeReplacement?: boolean } = {},
) {
  assertMayProcess(viewer);
  const db = await getDb();
  const { doc, courseId, studentUserId } = await loadRequest(db, viewer, id);
  if (!(await isCourseInScope(viewer, courseId, db))) throw new DocumentError("Este pedido está fora do seu âmbito.");
  if (doc.status !== expected || !canTransition(doc.status, action)) {
    throw new DocumentError("Este pedido mudou entretanto. Veja o estado actual antes de continuar.");
  }
  const reason = note.replace(/\s+/g, " ").trim();
  if (action === "recusar" && reason.length < 5) throw new DocumentError("Explique ao estudante porque é que o pedido foi recusado.");
  if (action === "anular" && reason.length < 5) throw new DocumentError("Explique porque é que o documento é anulado: fica no registo e é enviado ao estudante.");
  if (reason.length > 500) throw new DocumentError("A explicação tem no máximo 500 caracteres.");
  const payment = await requestFee(db, doc.invoiceId);
  if (action === "emitir" && payment.fee === "por_pagar") {
    throw new DocumentError(
      `O emolumento ainda não está pago (${formatKz(payment.amountCents! - payment.paidCents)} em falta, referência ${payment.reference}). O estudante paga na Tesouraria; depois pode emitir.`,
    );
  }

  const now = new Date();
  const to = DOCUMENT_TRANSITIONS[action].to;
  const set: Partial<typeof s.academicDocuments.$inferInsert> = { status: to };
  if (action === "iniciar") Object.assign(set, { processedBy: viewer.userId, processedAt: now });
  if (action === "emitir") {
    Object.assign(set, {
      issuedBy: viewer.userId,
      issuedAt: now,
      // Taking it straight from "solicitado" counts as having prepared it too.
      processedBy: doc.processedBy ?? viewer.userId,
      processedAt: doc.processedAt ?? now,
      verificationCode: randomBytes(8).toString("hex").toUpperCase(),
      content: await buildContent(db, viewer.tenantId, doc.studentId, (await documentTypeByCode(db, viewer.tenantId, doc.kind))!, doc.purpose, viewer.fullName),
    });
  }
  if (action === "levantar") Object.assign(set, { collectedBy: viewer.userId, collectedAt: now });
  if (action === "recusar") Object.assign(set, { rejectedBy: viewer.userId, rejectedAt: now, rejectionReason: reason });
  if (action === "anular") {
    Object.assign(set, { annulledBy: viewer.userId, annulledAt: now, annulmentReason: reason, freeReplacement: Boolean(opts.freeReplacement) });
  }

  await db.transaction(async (tx) => {
    const done = await tx
      .update(s.academicDocuments)
      .set(set)
      .where(and(eq(s.academicDocuments.id, doc.id), eq(s.academicDocuments.status, doc.status)))
      .returning({ id: s.academicDocuments.id });
    if (!done.length) throw new DocumentError("Este pedido mudou entretanto. Veja o estado actual antes de continuar.");

    const [student] = await tx.select({ name: s.users.fullName }).from(s.users).where(eq(s.users.id, studentUserId));
    // A refused request owes nothing: its unpaid emolumento goes with it. One already paid stays, for the Tesouraria to settle.
    let feeNote = "";
    if (action === "recusar" && doc.invoiceId && payment.fee === "por_pagar") {
      const [invoice] = await tx.select().from(s.invoices).where(eq(s.invoices.id, doc.invoiceId)).for("update");
      const [{ paid }] = await tx
        .select({ paid: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number) })
        .from(s.payments)
        .where(and(eq(s.payments.invoiceId, invoice.id), eq(s.payments.status, "valida")));
      if (paid === 0 && invoice.status !== "anulada") {
        await tx
          .update(s.invoices)
          .set({ status: "anulada", cancelledAt: now, cancelledBy: viewer.userId, cancellationReason: `Pedido de documento recusado: ${reason}` })
          .where(eq(s.invoices.id, invoice.id));
        await recordAudit(
          {
            tenantId: viewer.tenantId,
            actorUserId: viewer.userId,
            action: "factura.anulada",
            entityType: "factura",
            entityId: invoice.id,
            summary: `Anulou a cobrança ${invoice.reference} com a recusa do pedido de ${doc.title.toLowerCase()}: ${invoice.description}, ${formatKz(invoice.amountCents)}`,
            metadata: { reason, amountCents: invoice.amountCents, documentId: doc.id },
          },
          tx,
        );
        feeNote = " O emolumento foi anulado e já não tem de ser pago.";
      } else if (paid > 0) {
        feeNote = " Dirija-se à Tesouraria quanto ao emolumento já pago.";
      }
    } else if (action === "recusar" && payment.fee === "pago") {
      feeNote = " Dirija-se à Tesouraria quanto ao emolumento já pago.";
    }
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: `documento.${action}`,
        summary: `${actionSummary(action, doc.title, student?.name ?? "estudante", reason)}${
          action === "anular" && opts.freeReplacement ? " (o novo pedido é sem custo)" : ""
        }`,
        entityType: "documento",
        entityId: doc.id,
      },
      tx,
    );
    if (action === "emitir" || action === "recusar" || action === "anular") {
      await tx.insert(s.notifications).values({
        tenantId: viewer.tenantId,
        userId: studentUserId,
        kind: "documentos",
        title: action === "emitir" ? `${doc.title}: pronto` : action === "recusar" ? `${doc.title}: pedido recusado` : `${doc.title}: anulado`,
        body:
          action === "emitir"
            ? "Já pode ver e imprimir a versão digital no portal. O original assinado levanta-se na Secretaria, com o BI."
            : action === "recusar"
              ? `${reason}${feeNote}`
              : `${reason} O documento deixa de ser válido e o código de verificação mostra-o como anulado. Pode pedir um novo${
                  opts.freeReplacement ? ", sem pagar novo emolumento" : ""
                }.`,
        href: "/estudante/documentos",
      });
    }
  });
}

/* ───────────────────────── Issued documents ───────────────────────── */

/**
 * An issued document, to read and print: the student it belongs to, or the
 * Secretaria within its âmbito. Null when it doesn't exist, isn't issued, or
 * isn't theirs to see. An annulled one comes back with `annulled` set: it is
 * shown marked as annulled, and not offered for printing.
 */
export async function getIssuedDocument(viewer: Viewer, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const issuer = alias(s.users, "issuer");
  const [row] = await db
    .select({ doc: s.academicDocuments, studentUserId: s.students.userId, courseId: s.students.courseId, issuerName: issuer.fullName })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .leftJoin(issuer, eq(issuer.id, s.academicDocuments.issuedBy))
    .where(and(eq(s.academicDocuments.id, id), eq(s.academicDocuments.tenantId, viewer.tenantId)));
  if (!row || !row.doc.content || !row.doc.verificationCode) return null;
  if (!ISSUED_STATUSES.includes(row.doc.status)) return null;
  const mine = viewer.role === "student" && row.studentUserId === viewer.userId;
  if (!mine) {
    if (!can(viewer, "documentos.emitir")) return null;
    if (!(await isCourseInScope(viewer, row.courseId, db))) return null;
  }
  return {
    id: row.doc.id,
    kind: row.doc.kind,
    title: row.doc.title,
    issuedAt: row.doc.issuedAt!,
    verificationCode: row.doc.verificationCode,
    content: row.doc.content,
    annulled: row.doc.status === "anulado" && row.doc.annulledAt ? { at: row.doc.annulledAt, reason: row.doc.annulmentReason } : null,
  };
}
