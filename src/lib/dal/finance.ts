import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { needsReference, paidInFullOnly } from "@/lib/finance";
import { bankAccounts } from "@/lib/bank";
import { formatKz, todayInLuanda } from "@/lib/locale";
import { can, canAny, type Permission } from "@/lib/permissions";
import { addDays } from "./fees";
import { nextReceiptNumber, paidOn, recomputeInvoiceStatus } from "./ledger";
import { courseInScope } from "./scope";

/**
 * The Tesouraria: recording payments, reversing them, cancelling charges, and
 * what the cashier needs to see. Every write runs in one transaction that
 * locks the invoice, so two cashiers can't both collect the last kwanza of the
 * same propina, and the invoice's status is recomputed before it commits.
 * Every query is limited to the viewer's university and âmbito.
 */

export class FinanceError extends Error {}

export type PaymentMethod = (typeof s.paymentMethod.enumValues)[number];
export const PAYMENT_METHODS = s.paymentMethod.enumValues;

/** Methods that leave a reference (bank, Multicaixa, TPA): it is required, and can't be entered twice. */
export const METHODS_WITH_REFERENCE: readonly PaymentMethod[] = PAYMENT_METHODS.filter(needsReference);

const TREASURY: readonly Permission[] = ["pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios"];

function assertCan(viewer: Viewer, permission: Permission) {
  if (!can(viewer, permission)) throw new FinanceError("Não tem permissão para esta operação.");
}

function assertTreasury(viewer: Viewer) {
  if (!canAny(viewer, TREASURY)) throw new FinanceError("Não tem permissão para ver contas de estudantes.");
}

/** Text of a database error, including the driver's own message. */
function errorText(e: unknown) {
  const err = e as { message?: string; cause?: { message?: string } };
  return `${err?.message ?? ""} ${err?.cause?.message ?? ""}`;
}

/** A day in Luanda (UTC+1, no daylight saving) as an instant range. */
function luandaDay(day: string) {
  return { from: new Date(`${day}T00:00:00+01:00`), to: new Date(`${addDays(day, 1)}T00:00:00+01:00`) };
}

/* ───────────── Recording a payment ───────────── */

export type PaymentInput = {
  invoiceId: string;
  amountCents: number;
  method: PaymentMethod;
  transactionRef?: string | null;
  /** The day the money was received (YYYY-MM-DD); today when omitted. */
  paidOn?: string | null;
  /** Random key from the form, so a double submit records one payment. */
  requestKey?: string | null;
};

export type RecordedPayment = {
  paymentId: string;
  receiptNumber: string;
  verificationCode: string;
  invoiceStatus: string;
  /** False when this request had already been recorded (same request key). */
  created: boolean;
};

const MAX_BACKDATE_DAYS = 366;

export async function recordPayment(viewer: Viewer, input: PaymentInput, now = new Date()): Promise<RecordedPayment> {
  assertCan(viewer, "pagamentos.registar");
  const amount = input.amountCents;
  if (!Number.isInteger(amount) || amount <= 0) throw new FinanceError("Indique um valor maior que zero.");
  if (!PAYMENT_METHODS.includes(input.method)) throw new FinanceError("Escolha o meio de pagamento.");
  const transactionRef = input.transactionRef?.trim().toUpperCase() || null;
  if (transactionRef && transactionRef.length > 64) throw new FinanceError("A referência da transacção é demasiado longa.");
  if (!transactionRef && METHODS_WITH_REFERENCE.includes(input.method)) {
    throw new FinanceError("Indique a referência da transacção (consta do talão ou do comprovativo).");
  }

  const today = todayInLuanda(now);
  const paidOnDay = input.paidOn?.trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOnDay)) throw new FinanceError("Data de pagamento inválida.");
  if (paidOnDay > today) throw new FinanceError("A data de pagamento não pode ser futura.");
  if (paidOnDay < addDays(today, -MAX_BACKDATE_DAYS)) throw new FinanceError("A data de pagamento tem mais de um ano.");
  const paidAt = paidOnDay === today ? now : new Date(`${paidOnDay}T12:00:00+01:00`);

  const requestKey = input.requestKey?.trim() || null;
  const db = await getDb();
  const already = async () => {
    if (!requestKey) return null;
    const [p] = await db
      .select({ payment: s.payments, invoiceStatus: s.invoices.status })
      .from(s.payments)
      .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
      .where(and(eq(s.payments.tenantId, viewer.tenantId), eq(s.payments.requestKey, requestKey)));
    return p
      ? {
          paymentId: p.payment.id,
          receiptNumber: p.payment.receiptNumber,
          verificationCode: p.payment.verificationCode,
          invoiceStatus: p.invoiceStatus,
          created: false,
        }
      : null;
  };
  const previous = await already();
  if (previous) return previous;

  try {
    return await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as DB;
      const [row] = await tx
        .select({
          invoice: s.invoices,
          studentUserId: s.students.userId,
          studentNumber: s.students.studentNumber,
        })
        .from(s.invoices)
        .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
        .where(
          and(
            eq(s.invoices.id, input.invoiceId),
            eq(s.invoices.tenantId, viewer.tenantId),
            courseInScope(viewer, s.students.courseId),
          ),
        )
        .for("update", { of: s.invoices });
      if (!row) throw new FinanceError("Cobrança não encontrada.");
      const { invoice } = row;
      if (invoice.status === "anulada") throw new FinanceError("Esta cobrança foi anulada e não aceita pagamentos.");

      const outstanding = invoice.amountCents - (await paidOn(tx, invoice.id));
      if (outstanding <= 0) throw new FinanceError("Esta cobrança já está paga.");
      if (amount > outstanding) throw new FinanceError(`O valor excede o que falta pagar (${formatKz(outstanding)}).`);
      if (amount < outstanding) {
        const [institution] = await tx.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, viewer.tenantId));
        if (paidInFullOnly(institution?.settings, invoice.kind)) {
          throw new FinanceError(`Esta cobrança só se paga por inteiro: registe ${formatKz(outstanding)}.`);
        }
      }

      if (transactionRef) {
        const [dup] = await tx
          .select({ receipt: s.payments.receiptNumber })
          .from(s.payments)
          .where(
            and(
              eq(s.payments.tenantId, viewer.tenantId),
              eq(s.payments.method, input.method),
              eq(s.payments.transactionRef, transactionRef),
              eq(s.payments.status, "valida"),
            ),
          );
        if (dup) throw new FinanceError(`Esta transacção já foi registada no recibo ${dup.receipt}.`);
      }

      const receiptNumber = await nextReceiptNumber(tx, viewer.tenantId, now);
      const [payment] = await tx
        .insert(s.payments)
        .values({
          tenantId: viewer.tenantId,
          studentId: invoice.studentId,
          invoiceId: invoice.id,
          amountCents: amount,
          method: input.method,
          transactionRef,
          receiptNumber,
          paidAt,
          recordedBy: viewer.userId,
          recordedAt: now,
          requestKey,
        })
        .returning();
      const invoiceStatus = await recomputeInvoiceStatus(tx, invoice.id);

      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "pagamento.registado",
          entityType: "pagamento",
          entityId: payment.id,
          summary: `Registou o recibo ${receiptNumber}: ${formatKz(amount)} de ${row.studentNumber} (${invoice.description})`,
          metadata: { invoiceId: invoice.id, reference: invoice.reference, amountCents: amount, method: input.method, transactionRef },
        },
        tx,
      );
      await tx.insert(s.notifications).values({
        tenantId: viewer.tenantId,
        userId: row.studentUserId,
        kind: "financeiro",
        title: "Pagamento registado",
        body: `Recebemos ${formatKz(amount)} para ${invoice.description}. Recibo ${receiptNumber}.`,
        href: `/estudante/propinas/recibo/${payment.id}`,
      });

      return { paymentId: payment.id, receiptNumber, verificationCode: payment.verificationCode, invoiceStatus, created: true };
    });
  } catch (e) {
    if (e instanceof FinanceError) throw e;
    const text = errorText(e);
    // Two submits of the same form at the same moment: the second finds the first.
    if (text.includes("payments_request_key_uq")) {
      const first = await already();
      if (first) return first;
    }
    if (text.includes("payments_transaction_uq")) throw new FinanceError("Esta transacção já foi registada.");
    throw e;
  }
}

/* ───────────── Reversing a payment ───────────── */

function cleanReason(reason: string) {
  const r = reason.trim();
  if (r.length < 5) throw new FinanceError("Explique o motivo (pelo menos 5 caracteres).");
  if (r.length > 500) throw new FinanceError("O motivo é demasiado longo (máximo 500 caracteres).");
  return r;
}

export async function reversePayment(viewer: Viewer, paymentId: string, reason: string, now = new Date()) {
  assertCan(viewer, "pagamentos.anular");
  const why = cleanReason(reason);
  const db = await getDb();
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const [row] = await tx
      .select({ payment: s.payments, invoice: s.invoices, studentUserId: s.students.userId, studentNumber: s.students.studentNumber })
      .from(s.payments)
      .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
      .innerJoin(s.students, eq(s.students.id, s.payments.studentId))
      .where(
        and(eq(s.payments.id, paymentId), eq(s.payments.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)),
      )
      .for("update", { of: [s.payments, s.invoices] });
    if (!row) throw new FinanceError("Pagamento não encontrado.");
    const { payment, invoice } = row;
    if (payment.status === "anulada") throw new FinanceError("Este pagamento já foi anulado.");

    await tx
      .update(s.payments)
      .set({ status: "anulada", reversedAt: now, reversedBy: viewer.userId, reversalReason: why })
      .where(eq(s.payments.id, payment.id));
    const invoiceStatus = await recomputeInvoiceStatus(tx, invoice.id);

    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "pagamento.anulado",
        entityType: "pagamento",
        entityId: payment.id,
        summary: `Anulou o recibo ${payment.receiptNumber}: ${formatKz(payment.amountCents)} de ${row.studentNumber} (${invoice.description})`,
        metadata: { invoiceId: invoice.id, reason: why, amountCents: payment.amountCents },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: row.studentUserId,
      kind: "financeiro",
      title: "Pagamento anulado",
      body: `O recibo ${payment.receiptNumber} (${formatKz(payment.amountCents)}, ${invoice.description}) foi anulado. Motivo: ${why}`,
      href: "/estudante/propinas?vista=historico",
    });
    return { invoiceStatus };
  });
}

/* ───────────── Cancelling a charge ───────────── */

export async function cancelInvoice(viewer: Viewer, invoiceId: string, reason: string, now = new Date()) {
  assertCan(viewer, "facturas.anular");
  const why = cleanReason(reason);
  const db = await getDb();
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const [row] = await tx
      .select({ invoice: s.invoices, studentUserId: s.students.userId, studentNumber: s.students.studentNumber })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .where(
        and(eq(s.invoices.id, invoiceId), eq(s.invoices.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)),
      )
      .for("update", { of: s.invoices });
    if (!row) throw new FinanceError("Cobrança não encontrada.");
    const { invoice } = row;
    if (invoice.status === "anulada") throw new FinanceError("Esta cobrança já foi anulada.");
    if ((await paidOn(tx, invoice.id)) > 0) {
      throw new FinanceError("Esta cobrança tem pagamentos. Anule primeiro os pagamentos, se foram registados por engano.");
    }

    const cancel = { status: "anulada" as const, cancelledAt: now, cancelledBy: viewer.userId };
    await tx.update(s.invoices).set({ ...cancel, cancellationReason: why }).where(eq(s.invoices.id, invoice.id));

    // A late fee on a cancelled propina goes with it, unless it has been paid.
    const fines = await tx
      .select({ id: s.invoices.id })
      .from(s.invoices)
      .where(and(eq(s.invoices.penaltyForId, invoice.id), ne(s.invoices.status, "anulada")))
      .for("update");
    const cancelledFines: string[] = [];
    for (const f of fines) {
      if ((await paidOn(tx, f.id)) > 0) continue;
      await tx
        .update(s.invoices)
        .set({ ...cancel, cancellationReason: `Anulada com ${invoice.reference}: ${why}` })
        .where(eq(s.invoices.id, f.id));
      cancelledFines.push(f.id);
    }

    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "factura.anulada",
        entityType: "factura",
        entityId: invoice.id,
        summary: `Anulou a cobrança ${invoice.reference} de ${row.studentNumber}: ${invoice.description}, ${formatKz(invoice.amountCents)}`,
        metadata: { reason: why, amountCents: invoice.amountCents, finesCancelled: cancelledFines.length },
      },
      tx,
    );
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: row.studentUserId,
      kind: "financeiro",
      title: "Cobrança anulada",
      body: `${invoice.description} (${formatKz(invoice.amountCents)}) foi anulada e já não tem de ser paga. Motivo: ${why}`,
      href: "/estudante/propinas",
    });
    return { finesCancelled: cancelledFines.length };
  });
}

/* ───────────── Finding a student ───────────── */

/** Escape % and _ so a search for "10_" means those characters. */
const likeEscape = (term: string) => term.replace(/[\\%_]/g, (c) => `\\${c}`);

/** What a student still owes, overall and past due (cancelled charges and reversed payments excluded). */
function owedExpressions(today: string) {
  const owed = sql`greatest(i.amount_cents - coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id and p.status = 'valida'), 0), 0)`;
  return {
    outstanding: sql<number>`coalesce((select sum(${owed}) from invoices i where i.student_id = "students"."id" and i.status <> 'anulada'), 0)::bigint`.mapWith(Number),
    overdue: sql<number>`coalesce((select sum(${owed}) from invoices i where i.student_id = "students"."id" and i.status <> 'anulada' and i.due_date < ${today}), 0)::bigint`.mapWith(Number),
  };
}

export async function findStudents(viewer: Viewer, query: string, now = new Date()) {
  assertTreasury(viewer);
  const term = query.trim();
  if (term.length < 2) return [];
  const db = await getDb();
  const pattern = likeEscape(term);
  const { outstanding, overdue } = owedExpressions(todayInLuanda(now));
  return db
    .select({
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      fullName: s.users.fullName,
      biNumber: s.users.biNumber,
      course: s.courses.name,
      yearOfStudy: s.students.currentYearOfStudy,
      outstanding,
      overdue,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .where(
      and(
        eq(s.students.tenantId, viewer.tenantId),
        courseInScope(viewer, s.students.courseId),
        or(
          sql`${s.users.fullName} ilike ${`%${pattern}%`}`,
          sql`${s.students.studentNumber} ilike ${`${pattern}%`}`,
          sql`${s.users.biNumber} ilike ${`${pattern}%`}`,
          sql`${s.users.email} ilike ${`${pattern}%`}`,
        ),
      ),
    )
    .orderBy(asc(s.users.fullName))
    .limit(20);
}

/* ───────────── A student's account ───────────── */

export async function getStudentAccount(viewer: Viewer, studentId: string, now = new Date()) {
  assertTreasury(viewer);
  const db = await getDb();
  const [student] = await db
    .select({
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      status: s.students.status,
      yearOfStudy: s.students.currentYearOfStudy,
      fullName: s.users.fullName,
      biNumber: s.users.biNumber,
      email: s.users.email,
      phone: s.users.phone,
      course: s.courses.name,
      classCode: s.classGroups.code,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  if (!student) return null;

  const canceller = alias(s.users, "canceller");
  const invoiceRows = await db
    .select({ invoice: s.invoices, cancelledByName: canceller.fullName })
    .from(s.invoices)
    .leftJoin(canceller, eq(canceller.id, s.invoices.cancelledBy))
    .where(and(eq(s.invoices.tenantId, viewer.tenantId), eq(s.invoices.studentId, studentId)))
    .orderBy(asc(s.invoices.dueDate), asc(s.invoices.createdAt));

  const recorder = alias(s.users, "recorder");
  const reverser = alias(s.users, "reverser");
  const payments = await db
    .select({
      payment: s.payments,
      description: s.invoices.description,
      reference: s.invoices.reference,
      recordedByName: recorder.fullName,
      reversedByName: reverser.fullName,
    })
    .from(s.payments)
    .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
    .leftJoin(recorder, eq(recorder.id, s.payments.recordedBy))
    .leftJoin(reverser, eq(reverser.id, s.payments.reversedBy))
    .where(and(eq(s.payments.tenantId, viewer.tenantId), eq(s.payments.studentId, studentId)))
    .orderBy(desc(s.payments.paidAt));

  const paidBy = new Map<string, number>();
  for (const { payment } of payments) {
    if (payment.status === "valida") paidBy.set(payment.invoiceId, (paidBy.get(payment.invoiceId) ?? 0) + payment.amountCents);
  }
  const today = todayInLuanda(now);
  const [institution] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, viewer.tenantId));
  const invoices = invoiceRows.map(({ invoice, cancelledByName }) => {
    const paidCents = paidBy.get(invoice.id) ?? 0;
    const cancelled = invoice.status === "anulada";
    const outstanding = cancelled ? 0 : Math.max(invoice.amountCents - paidCents, 0);
    return {
      ...invoice,
      cancelledByName,
      paidCents,
      outstanding,
      overdue: outstanding > 0 && invoice.dueDate < today,
      /** Taken only in full (Definições): the payment is what is still owed. */
      wholeOnly: paidInFullOnly(institution?.settings, invoice.kind),
    };
  });
  const open = invoices.filter((i) => i.outstanding > 0);

  return {
    student,
    invoices,
    open,
    payments,
    /** Where transfers and deposits should have gone, to check against the proof. */
    bankAccounts: bankAccounts(institution?.settings),
    outstandingTotal: open.reduce((sum, i) => sum + i.outstanding, 0),
    overdueTotal: open.filter((i) => i.overdue).reduce((sum, i) => sum + i.outstanding, 0),
    paidTotal: payments.filter((p) => p.payment.status === "valida").reduce((sum, p) => sum + p.payment.amountCents, 0),
  };
}

/** A receipt as the Tesouraria prints it. */
export async function getPaymentForStaff(viewer: Viewer, paymentId: string) {
  assertTreasury(viewer);
  const db = await getDb();
  const recorder = alias(s.users, "recorder");
  const [row] = await db
    .select({
      payment: s.payments,
      invoice: s.invoices,
      institution: s.institutions,
      student: {
        id: s.students.id,
        studentNumber: s.students.studentNumber,
        fullName: s.users.fullName,
        biNumber: s.users.biNumber,
        course: s.courses.name,
      },
      recordedByName: recorder.fullName,
    })
    .from(s.payments)
    .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
    .innerJoin(s.institutions, eq(s.institutions.id, s.payments.tenantId))
    .innerJoin(s.students, eq(s.students.id, s.payments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(recorder, eq(recorder.id, s.payments.recordedBy))
    .where(and(eq(s.payments.id, paymentId), eq(s.payments.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  return row ?? null;
}

/* ───────────── Reports ───────────── */

/** Students with charges past their due date, largest debt first. */
export async function listDebtors(viewer: Viewer, now = new Date()) {
  assertCan(viewer, "tesouraria.relatorios");
  const today = todayInLuanda(now);
  const db = await getDb();
  const owed = sql`greatest(${s.invoices.amountCents} - coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = "invoices"."id" and p.status = 'valida'), 0), 0)`;
  const rows = await db
    .select({
      studentId: s.students.id,
      studentNumber: s.students.studentNumber,
      fullName: s.users.fullName,
      phone: s.users.phone,
      course: s.courses.name,
      overdue: sql<number>`sum(${owed})::bigint`.mapWith(Number),
      charges: sql<number>`count(*) filter (where ${owed} > 0)::int`,
      oldestDue: sql<string>`min(${s.invoices.dueDate}) filter (where ${owed} > 0)`,
    })
    .from(s.invoices)
    .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .where(
      and(
        eq(s.invoices.tenantId, viewer.tenantId),
        inArray(s.invoices.status, ["pendente", "parcial"]),
        lt(s.invoices.dueDate, today),
        courseInScope(viewer, s.students.courseId),
      ),
    )
    .groupBy(s.students.id, s.users.id, s.courses.id)
    .having(sql`sum(${owed}) > 0`)
    .orderBy(desc(sql`sum(${owed})`), asc(s.users.fullName))
    .limit(500);
  return { today, rows, total: rows.reduce((sum, r) => sum + r.overdue, 0) };
}

/**
 * One day at the Tesouraria (fecho de caixa): payments recorded that day that
 * are still valid, and reversals made that day, by method and by cashier.
 * With the reports permission it covers everyone; a cashier without it sees
 * only their own.
 */
export async function cashSummary(viewer: Viewer, opts: { day?: string; cashierId?: string | null } = {}, now = new Date()) {
  if (!can(viewer, "tesouraria.relatorios")) assertCan(viewer, "pagamentos.registar");
  const day = opts.day && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : todayInLuanda(now);
  const cashierId = can(viewer, "tesouraria.relatorios") ? (opts.cashierId ?? null) : viewer.userId;
  const { from, to } = luandaDay(day);
  const db = await getDb();
  const recorder = alias(s.users, "recorder");
  const base = [eq(s.payments.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)];
  const columns = {
    id: s.payments.id,
    receiptNumber: s.payments.receiptNumber,
    amountCents: s.payments.amountCents,
    method: s.payments.method,
    transactionRef: s.payments.transactionRef,
    recordedAt: s.payments.recordedAt,
    recordedBy: s.payments.recordedBy,
    recordedByName: recorder.fullName,
    reversedAt: s.payments.reversedAt,
    reversalReason: s.payments.reversalReason,
    studentNumber: s.students.studentNumber,
    studentName: s.users.fullName,
    description: s.invoices.description,
  };
  const query = () =>
    db
      .select(columns)
      .from(s.payments)
      .innerJoin(s.invoices, eq(s.invoices.id, s.payments.invoiceId))
      .innerJoin(s.students, eq(s.students.id, s.payments.studentId))
      .innerJoin(s.users, eq(s.users.id, s.students.userId))
      .leftJoin(recorder, eq(recorder.id, s.payments.recordedBy));

  // Every receipt issued that day, reversed ones included, so the numbering shows no gaps.
  const issued = await query()
    .where(
      and(
        ...base,
        gte(s.payments.recordedAt, from),
        lt(s.payments.recordedAt, to),
        cashierId ? eq(s.payments.recordedBy, cashierId) : undefined,
      ),
    )
    .orderBy(asc(s.payments.recordedAt));
  // What is still valid is what the till and the bank slips must add up to.
  const received = issued.filter((r) => r.reversedAt === null);
  const reversed = await query()
    .where(
      and(
        ...base,
        eq(s.payments.status, "anulada"),
        gte(s.payments.reversedAt, from),
        lt(s.payments.reversedAt, to),
        cashierId ? eq(s.payments.recordedBy, cashierId) : undefined,
      ),
    )
    .orderBy(asc(s.payments.reversedAt));

  const sumBy = <K extends string>(rows: typeof received, key: (r: (typeof received)[number]) => K) => {
    const out = new Map<K, { count: number; amountCents: number }>();
    for (const r of rows) {
      const k = key(r);
      const t = out.get(k) ?? { count: 0, amountCents: 0 };
      out.set(k, { count: t.count + 1, amountCents: t.amountCents + r.amountCents });
    }
    return [...out].map(([k, t]) => ({ key: k, ...t }));
  };
  return {
    day,
    cashierId,
    issued,
    received,
    reversed,
    byMethod: sumBy(received, (r) => r.method),
    byCashier: sumBy(received, (r) => r.recordedByName ?? "Sem registo"),
    totalCents: received.reduce((sum, r) => sum + r.amountCents, 0),
    reversedCents: reversed.reduce((sum, r) => sum + r.amountCents, 0),
  };
}
