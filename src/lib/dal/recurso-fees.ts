import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { EPOCH_LABEL, formatDate, formatKz, todayInLuanda } from "@/lib/locale";
import { can } from "@/lib/permissions";
import {
  RESIT_EXAM_NAME,
  RESIT_FEE_NAME,
  recursoFeeDueDate,
  recursoFeeState,
  resitFeeFor,
  resitFeeRequired,
  exemptionReason,
  withdrawalReason,
  type RecursoFeeState,
  type ResitEpoch,
} from "@/lib/recurso-fee";
import { courseInScope, isCourseInScope } from "./scope";

/**
 * Exam fees of the resits (src/lib/recurso-fee.ts)
 *
 * - When a student is admitted to a recurso (the pauta opening) or to an
 *   época especial (opening it, or admitting one more), they are charged the
 *   fee for their course (its fee plan's, else the university's), an
 *   emolumento paid at the Tesouraria, due in a week or the day before the
 *   exam if that is sooner. Someone admitted again after withdrawing reuses a
 *   fee they had paid.
 * - The pautas show where each student's fee stands. When the university
 *   requires it, a student who hasn't paid may only be marked absent, and a
 *   pauta with an exam grade for an unpaid student can't be submitted or
 *   validated.
 * - A student who won't sit the exam withdraws from the portal (or the
 *   Secretaria records it for them, with a reason) before it starts and
 *   before the docente enters anything for them: they leave the pauta and the
 *   unpaid charge is cancelled. A fee paid in full stays paid (no refunds);
 *   one paid in part is settled at the Tesouraria first. The Secretaria may
 *   admit a withdrawn student to the recurso again, on the same terms.
 * - The Secretaria may exempt a student from these fees on their record, with
 *   a reason: they aren't charged from then on, and their unpaid charges on
 *   pautas not yet published are waived. On a pauta it may also waive one
 *   unpaid charge, with a reason ("Taxa isenta"). A waiver outlives a
 *   withdrawal and readmission, like a paid fee.
 */

export class RecursoFeeError extends Error {}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Reader = Pick<DB, "select">;

/** When the resit exam of each disciplina starts, if it has been scheduled. */
async function examStart(db: Reader, tenantId: string, offeringIds: string[], epoch: ResitEpoch) {
  if (!offeringIds.length) return new Map<string, Date>();
  const rows = await db
    .select({ offeringId: s.examSessions.offeringId, startsAt: sql<Date>`min(${s.examSessions.startsAt})`.mapWith((v) => new Date(v)) })
    .from(s.examSessions)
    .where(
      and(
        eq(s.examSessions.tenantId, tenantId),
        inArray(s.examSessions.offeringId, offeringIds),
        eq(s.examSessions.epoch, epoch),
        eq(s.examSessions.kind, "exame"),
      ),
    )
    .groupBy(s.examSessions.offeringId);
  return new Map(rows.map((r) => [r.offeringId, r.startsAt]));
}

/** The fee a disciplina's students pay for this epoch: their course's fee plan for the year, else the university's. */
export async function resitFeeCentsFor(db: Reader, tenantId: string, offeringId: string, epoch: ResitEpoch) {
  const [row] = await db
    .select({ settings: s.institutions.settings, recurso: s.feePlans.recursoFeeCents, especial: s.feePlans.especialFeeCents })
    .from(s.offerings)
    .innerJoin(s.institutions, eq(s.institutions.id, s.offerings.tenantId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .leftJoin(
      s.feePlans,
      and(eq(s.feePlans.tenantId, s.offerings.tenantId), eq(s.feePlans.courseId, s.disciplines.courseId), eq(s.feePlans.academicYearId, s.semesters.academicYearId)),
    )
    .where(and(eq(s.offerings.id, offeringId), eq(s.offerings.tenantId, tenantId)));
  if (!row) return 0;
  return resitFeeFor(epoch, row.settings, { recursoFeeCents: row.recurso, especialFeeCents: row.especial });
}

/** Whether the university requires the fee paid before an exam grade is entered. */
export async function feeRequired(db: Reader, tenantId: string) {
  const [inst] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, tenantId));
  return resitFeeRequired(inst?.settings);
}

/**
 * What a student admitted to a resit pauta owes for it: a charge (new, or one
 * from an earlier admission to the same pauta that was paid or waived), or
 * nothing because their record exempts them.
 */
export type ResitCharge =
  | { reference: string; dueDate: string; amountCents: number; reused: boolean; waived: boolean }
  | { exempt: string };

export const isExempt = (fee: ResitCharge): fee is { exempt: string } => "exempt" in fee;

/**
 * Charge the fee to students being admitted to a resit pauta, inside that
 * transaction. A student who had withdrawn from this pauta with the fee paid
 * or waived keeps it; one exempt on their record isn't charged. Returns each
 * student's charge (none at all when the disciplina has no fee).
 */
export async function chargeResitFees(
  tx: Tx,
  input: { tenantId: string; sheetId: string; offeringId: string; epoch: ResitEpoch; label: string; students: { studentId: string; number: string }[]; now: Date },
) {
  const charged = new Map<string, ResitCharge>();
  if (!input.students.length) return charged;
  const ids = input.students.map((st) => st.studentId);
  // A fee paid or waived on an earlier admission to this pauta is kept for the next.
  const kept = await tx
    .select({ studentId: s.recursoFees.studentId, fee: s.recursoFees, invoice: s.invoices })
    .from(s.recursoFees)
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .where(
      and(
        eq(s.recursoFees.gradeSheetId, input.sheetId),
        inArray(s.recursoFees.studentId, ids),
        isNotNull(s.recursoFees.withdrawnAt),
        sql`(${s.invoices.status} = 'paga' or (${s.invoices.status} = 'anulada' and ${s.recursoFees.exemptedAt} is not null))`,
      ),
    )
    .orderBy(desc(s.recursoFees.withdrawnAt));
  for (const k of kept) {
    if (charged.has(k.studentId)) continue;
    const waived = k.invoice.status === "anulada";
    await tx.insert(s.recursoFees).values({
      tenantId: input.tenantId,
      gradeSheetId: input.sheetId,
      studentId: k.studentId,
      invoiceId: k.invoice.id,
      ...(waived && { exemptedAt: k.fee.exemptedAt, exemptedBy: k.fee.exemptedBy, exemptionReason: k.fee.exemptionReason }),
    });
    charged.set(k.studentId, { reference: k.invoice.reference, dueDate: k.invoice.dueDate, amountCents: k.invoice.amountCents, reused: true, waived });
  }
  const feeCents = await resitFeeCentsFor(tx, input.tenantId, input.offeringId, input.epoch);
  if (feeCents <= 0) return charged;
  const exempt = await tx
    .select({ id: s.students.id, reason: s.students.resitFeeExemption })
    .from(s.students)
    .where(and(inArray(s.students.id, ids.filter((id) => !charged.has(id))), isNotNull(s.students.resitFeeExemption)));
  for (const e of exempt) charged.set(e.id, { exempt: e.reason! });
  const fresh = input.students.filter((st) => !charged.has(st.studentId));
  if (!fresh.length) return charged;

  const [offering] = await tx
    .select({ academicYearId: s.semesters.academicYearId })
    .from(s.offerings)
    .innerJoin(s.semesters, eq(s.semesters.id, s.offerings.semesterId))
    .where(eq(s.offerings.id, input.offeringId));
  const exam = (await examStart(tx, input.tenantId, [input.offeringId], input.epoch)).get(input.offeringId);
  const dueDate = recursoFeeDueDate(todayInLuanda(input.now), exam ? todayInLuanda(exam) : null);
  const invoices = await tx
    .insert(s.invoices)
    .values(
      fresh.map((st) => ({
        tenantId: input.tenantId,
        studentId: st.studentId,
        academicYearId: offering?.academicYearId ?? null,
        kind: "emolumento" as const,
        description: `${RESIT_EXAM_NAME[input.epoch]} — ${input.label}`,
        // R (recurso) or E (especial) + student number + random hex digits: unique, and the Tesouraria can tell whose it is.
        reference: `${input.epoch === "recurso" ? "R" : "E"}${st.number}${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`,
        amountCents: feeCents,
        dueDate,
      })),
    )
    .returning({ id: s.invoices.id, studentId: s.invoices.studentId, reference: s.invoices.reference });
  await tx
    .insert(s.recursoFees)
    .values(invoices.map((i) => ({ tenantId: input.tenantId, gradeSheetId: input.sheetId, studentId: i.studentId, invoiceId: i.id })));
  for (const i of invoices) charged.set(i.studentId, { reference: i.reference, dueDate, amountCents: feeCents, reused: false, waived: false });
  return charged;
}

/** The fee's part of a student's notice of admission. */
export function feeNotice(epoch: ResitEpoch, fee: ResitCharge) {
  if (isExempt(fee)) return `Está isento(a) da ${RESIT_FEE_NAME[epoch]}.`;
  if (fee.waived) return `A ${RESIT_FEE_NAME[epoch]} (referência ${fee.reference}) continua isenta.`;
  if (fee.reused) return `A ${RESIT_FEE_NAME[epoch]} que já pagou (referência ${fee.reference}) continua a valer.`;
  return `${RESIT_FEE_NAME[epoch].charAt(0).toUpperCase()}${RESIT_FEE_NAME[epoch].slice(1)}: ${formatKz(fee.amountCents)}, referência ${fee.reference}, a pagar na Tesouraria até ${formatDate(fee.dueDate)}. Se não for fazer o exame, desista em Notas antes de ele começar: a taxa é anulada.`;
}

/** The fee's part of the activity log's line for one student admitted: "; taxa R… de 2 500,00 Kz" and the like. */
export function feeAuditNote(fee: ResitCharge | undefined, fresh = "taxa") {
  if (!fee) return "";
  if (isExempt(fee)) return "; isento(a) da taxa no registo";
  if (fee.waived) return `; a taxa ${fee.reference} continua isenta`;
  if (fee.reused) return `; a taxa ${fee.reference} já paga continua a valer`;
  return `; ${fresh} ${fee.reference} de ${formatKz(fee.amountCents)}`;
}

/** A resit fee whose due date followed its exam: whose, which charge, from and to. */
export type RedatedFee = { userId: string; reference: string; amountCents: number; from: string; to: string };

/**
 * After a resit's exam is set, moved or cancelled in Horários (inside that
 * transaction), its fees still owed follow it: each is due again the day
 * before the exam, or a week after it was charged if that is sooner (a week
 * when there is no exam). A due date is never moved into the past: one
 * already past stays, one that would be is today. A student reminded before
 * a date now later is reminded again. Fees paid, cancelled, waived or of a
 * withdrawn student, and pautas already published, are left alone; each
 * change is in the Tesouraria's log. Returns the fees changed, for the
 * caller to tell the students.
 */
export async function redateResitFees(
  tx: Tx,
  input: { tenantId: string; actorUserId: string; offeringId: string; epoch: ResitEpoch; why: string; now: Date },
): Promise<RedatedFee[]> {
  const exam = (await examStart(tx, input.tenantId, [input.offeringId], input.epoch)).get(input.offeringId);
  const examDay = exam ? todayInLuanda(exam) : null;
  const today = todayInLuanda(input.now);
  const owed = await tx
    .select({
      invoiceId: s.invoices.id,
      reference: s.invoices.reference,
      description: s.invoices.description,
      amountCents: s.invoices.amountCents,
      dueDate: s.invoices.dueDate,
      chargedAt: s.invoices.createdAt,
      sheetId: s.recursoFees.gradeSheetId,
      userId: s.students.userId,
    })
    .from(s.recursoFees)
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.recursoFees.gradeSheetId))
    .innerJoin(s.students, eq(s.students.id, s.recursoFees.studentId))
    .where(
      and(
        eq(s.recursoFees.tenantId, input.tenantId),
        eq(s.gradeSheets.offeringId, input.offeringId),
        eq(s.gradeSheets.epoch, input.epoch),
        ne(s.gradeSheets.status, "publicada"),
        isNull(s.recursoFees.withdrawnAt),
        isNull(s.recursoFees.exemptedAt),
        inArray(s.invoices.status, ["pendente", "parcial"]),
      ),
    );
  const changed: RedatedFee[] = [];
  for (const f of owed) {
    let to = recursoFeeDueDate(todayInLuanda(f.chargedAt), examDay);
    if (to < today) to = f.dueDate < today ? f.dueDate : today;
    if (to === f.dueDate) continue;
    await tx
      .update(s.invoices)
      .set({ dueDate: to, ...(to > f.dueDate && { reminderSentAt: null }) })
      .where(eq(s.invoices.id, f.invoiceId));
    await recordAudit(
      {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        action: "factura.prazo_alterado",
        entityType: "factura",
        entityId: f.invoiceId,
        summary: `Mudou o prazo da cobrança ${f.reference} (${f.description}, ${formatKz(f.amountCents)}) de ${formatDate(f.dueDate)} para ${formatDate(to)}: ${input.why}`,
        metadata: { from: f.dueDate, to, gradeSheetId: f.sheetId },
      },
      tx,
    );
    changed.push({ userId: f.userId, reference: f.reference, amountCents: f.amountCents, from: f.dueDate, to });
  }
  return changed;
}

/** The sentence telling a student their resit fee's new due date. */
export function redatedNotice(epoch: ResitEpoch, fee: RedatedFee) {
  return `A ${RESIT_FEE_NAME[epoch]} (referência ${fee.reference}, ${formatKz(fee.amountCents)}) passa a ser paga na Tesouraria até ${formatDate(fee.to)} (era ${formatDate(fee.from)}).`;
}

/** The students on a resit pauta whose fee is still owed (not paid in full, not cancelled). */
export async function owedOn(db: Reader, sheetId: string) {
  const rows = await db
    .select({ studentId: s.recursoFees.studentId })
    .from(s.recursoFees)
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .where(and(eq(s.recursoFees.gradeSheetId, sheetId), isNull(s.recursoFees.withdrawnAt), inArray(s.invoices.status, ["pendente", "parcial"])));
  return new Set(rows.map((r) => r.studentId));
}

export type RecursoFeeLine = {
  state: RecursoFeeState;
  amountCents: number;
  reference: string;
  dueDate: string;
  /** Why it was waived, when it was ("isenta"). */
  exemption: string | null;
};

/** Why a withdrawal can't happen any more, or null while it can. */
function withdrawalBlock(r: { status: string; examStart: Date | undefined; touched: boolean | null; invoiceStatus: string }, now: Date) {
  if (r.status !== "rascunho" && r.status !== "devolvida") return "O docente já submeteu a pauta.";
  if (r.examStart && r.examStart <= now) return `O exame começou a ${formatDate(r.examStart)}.`;
  if (r.touched) return "O docente já lançou o exame.";
  if (r.invoiceStatus === "parcial") return "Já foi paga parte da taxa: para desistir, acerte-a primeiro na Tesouraria.";
  return null;
}

/**
 * Whether the docente has entered anything for this line of the pauta (an
 * exam, an absence, any change). The grade's id is written out in full: in a
 * query on grades alone, drizzle leaves it bare, and inside the subquery a
 * bare "id" would be the log's own.
 */
const touched = () =>
  sql<boolean>`(${s.grades.exam} is not null or ${s.grades.examAbsent} or exists (select 1 from grade_audit_log l where l.grade_id = "grades"."id"))`;

/**
 * A resit pauta's fees, for the pautas (the caller has already checked the
 * viewer may open it): each student's on the pauta, whether the fee must be
 * paid first, who could still withdraw, whose unpaid charge may be waived,
 * who is on it uncharged because their record exempts them, and those who
 * withdrew (the latest time, for students no longer on it), with whether they
 * may be admitted again.
 */
export async function recursoFeesOf(db: Reader, tenantId: string, sheetId: string, now = new Date()) {
  const today = todayInLuanda(now);
  const withdrawer = alias(s.users, "withdrawer");
  const [sheet] = await db
    .select({ status: s.gradeSheets.status, epoch: s.gradeSheets.epoch, offeringId: s.gradeSheets.offeringId })
    .from(s.gradeSheets)
    .where(eq(s.gradeSheets.id, sheetId));
  const rows = await db
    .select({
      studentId: s.recursoFees.studentId,
      name: s.users.fullName,
      number: s.students.studentNumber,
      withdrawnAt: s.recursoFees.withdrawnAt,
      withdrawnBy: withdrawer.fullName,
      bySelf: sql<boolean>`${s.recursoFees.withdrawnBy} = ${s.students.userId}`,
      reason: s.recursoFees.withdrawalReason,
      exemptedAt: s.recursoFees.exemptedAt,
      exemption: s.recursoFees.exemptionReason,
      status: s.invoices.status,
      dueDate: s.invoices.dueDate,
      amountCents: s.invoices.amountCents,
      reference: s.invoices.reference,
      touched: touched(),
    })
    .from(s.recursoFees)
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .innerJoin(s.students, eq(s.students.id, s.recursoFees.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .leftJoin(withdrawer, eq(withdrawer.id, s.recursoFees.withdrawnBy))
    .leftJoin(s.grades, and(eq(s.grades.gradeSheetId, s.recursoFees.gradeSheetId), eq(s.grades.studentId, s.recursoFees.studentId)))
    .where(and(eq(s.recursoFees.tenantId, tenantId), eq(s.recursoFees.gradeSheetId, sheetId)))
    .orderBy(asc(s.users.fullName), desc(s.recursoFees.withdrawnAt));
  const epoch = sheet?.epoch === "especial" ? "especial" : "recurso";
  const exam = sheet ? (await examStart(db, tenantId, [sheet.offeringId], epoch)).get(sheet.offeringId) : undefined;
  const open = sheet ? (sheet.status === "rascunho" || sheet.status === "devolvida") && !(exam && exam <= now) : false;
  const line = (r: (typeof rows)[number]): RecursoFeeLine => ({
    state: recursoFeeState(r, today, r.exemptedAt !== null),
    amountCents: r.amountCents,
    reference: r.reference,
    dueDate: r.dueDate,
    exemption: r.exemption,
  });
  const active = rows.filter((r) => !r.withdrawnAt);
  const onPauta = new Set(active.map((r) => r.studentId));
  // On the pauta with no charge because their record exempts them (only worth saying when the disciplina has a fee).
  const exemptOnRecord =
    sheet && (await resitFeeCentsFor(db, tenantId, sheet.offeringId, epoch)) > 0
      ? (
          await db
            .select({ studentId: s.students.id, reason: s.students.resitFeeExemption })
            .from(s.grades)
            .innerJoin(s.students, eq(s.students.id, s.grades.studentId))
            .where(and(eq(s.grades.gradeSheetId, sheetId), isNotNull(s.students.resitFeeExemption)))
        ).filter((r) => !onPauta.has(r.studentId))
      : [];
  const seen = new Set<string>();
  const withdrawn = rows.filter((r) => r.withdrawnAt && !onPauta.has(r.studentId) && !seen.has(r.studentId) && seen.add(r.studentId));
  return {
    required: await feeRequired(db, tenantId),
    fees: new Map(active.map((r) => [r.studentId, line(r)])),
    /** Students on the pauta whose record exempts them from the fee, with the reason. */
    exempt: new Map(exemptOnRecord.map((r) => [r.studentId, r.reason!])),
    /** Whose charge the Secretaria may still waive: nothing paid yet, the pauta not published. */
    waivable:
      sheet && sheet.status !== "publicada"
        ? active.filter((r) => r.status === "pendente").map((r) => ({ studentId: r.studentId, name: r.name, number: r.number, reference: r.reference }))
        : [],
    /** Who the Secretaria may still withdraw (the recurso only: the época especial has its own removal). */
    withdrawable:
      epoch === "recurso"
        ? active
            .filter((r) => !withdrawalBlock({ status: sheet!.status, examStart: exam, touched: r.touched, invoiceStatus: r.status }, now))
            .map((r) => ({ studentId: r.studentId, name: r.name, number: r.number }))
        : [],
    withdrawn: withdrawn.map((r) => ({
      studentId: r.studentId,
      name: r.name,
      number: r.number,
      withdrawnAt: r.withdrawnAt!,
      withdrawnBy: r.bySelf ? null : r.withdrawnBy,
      reason: r.reason,
      /** Readmitted from here for the recurso; the época especial admits from its own form. */
      readmittable: epoch === "recurso" && open,
      ...line(r),
    })),
  };
}

async function studentOf(db: Reader, viewer: Viewer) {
  if (viewer.role !== "student") throw new RecursoFeeError("Só o estudante desiste do seu exame.");
  const [row] = await db
    .select({ id: s.students.id, number: s.students.studentNumber, userId: s.students.userId })
    .from(s.students)
    .where(and(eq(s.students.tenantId, viewer.tenantId), eq(s.students.userId, viewer.userId)));
  if (!row) throw new RecursoFeeError("Estudante não encontrado.");
  return { ...row, name: viewer.fullName };
}

/**
 * The student's resits not yet published that carry a fee: the disciplina,
 * the época, the exam if scheduled, the fee and whether they may still withdraw.
 */
export async function getMyResits(viewer: Viewer, now = new Date()) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  const rows = await db
    .select({
      sheetId: s.gradeSheets.id,
      offeringId: s.gradeSheets.offeringId,
      epoch: s.gradeSheets.epoch,
      status: s.gradeSheets.status,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      withdrawnAt: s.recursoFees.withdrawnAt,
      withdrawnBySelf: sql<boolean>`${s.recursoFees.withdrawnBy} = ${viewer.userId}`,
      exemptedAt: s.recursoFees.exemptedAt,
      exemption: s.recursoFees.exemptionReason,
      invoiceStatus: s.invoices.status,
      dueDate: s.invoices.dueDate,
      amountCents: s.invoices.amountCents,
      reference: s.invoices.reference,
      touched: touched(),
    })
    .from(s.recursoFees)
    .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.recursoFees.gradeSheetId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .leftJoin(s.grades, and(eq(s.grades.gradeSheetId, s.recursoFees.gradeSheetId), eq(s.grades.studentId, s.recursoFees.studentId)))
    .where(and(eq(s.recursoFees.tenantId, viewer.tenantId), eq(s.recursoFees.studentId, me.id), ne(s.gradeSheets.status, "publicada")))
    .orderBy(asc(s.disciplines.name), asc(s.gradeSheets.epoch), sql`${s.recursoFees.withdrawnAt} is null desc`, desc(s.recursoFees.withdrawnAt));
  // One line per pauta: the current admission, else the latest withdrawal.
  const seen = new Set<string>();
  const latest = rows.filter((r) => !seen.has(r.sheetId) && seen.add(r.sheetId));
  const exams = new Map<string, Date>();
  for (const epoch of ["recurso", "especial"] as const) {
    const ids = latest.filter((r) => r.epoch === epoch).map((r) => r.offeringId);
    for (const [k, v] of await examStart(db, viewer.tenantId, ids, epoch)) exams.set(`${epoch}:${k}`, v);
  }
  const today = todayInLuanda(now);
  return latest.map((r) => {
    const epoch = r.epoch as ResitEpoch;
    const start = exams.get(`${epoch}:${r.offeringId}`);
    return {
      sheetId: r.sheetId,
      epoch,
      discipline: r.discipline,
      classCode: r.classCode,
      examStart: start ?? null,
      withdrawnAt: r.withdrawnAt,
      /** Taken off by the Secretaria rather than by the student. */
      withdrawnByStaff: Boolean(r.withdrawnAt && !r.withdrawnBySelf),
      fee: {
        state: recursoFeeState({ status: r.invoiceStatus, dueDate: r.dueDate }, today, r.exemptedAt !== null),
        amountCents: r.amountCents,
        reference: r.reference,
        dueDate: r.dueDate,
        exemption: r.exemption,
      } satisfies RecursoFeeLine,
      blocked: r.withdrawnAt ? null : withdrawalBlock({ status: r.status, examStart: start, touched: r.touched, invoiceStatus: r.invoiceStatus }, now),
    };
  });
}

type Who = { id: string; number: string; name: string; userId: string };

/**
 * Take a student off a resit pauta they were charged for, inside a
 * transaction that holds the pauta: checks it may still happen, settles the
 * fee (cancelled if unpaid, kept if paid in full, refused if paid in part),
 * deletes their line, and records it. `reason` is the Secretaria's, null when
 * the student does it.
 */
async function withdraw(tx: Tx, viewer: Viewer, sheetId: string, who: Who, reason: string | null, now: Date) {
  const [sheet] = await tx
    .select({ status: s.gradeSheets.status, epoch: s.gradeSheets.epoch, offeringId: s.gradeSheets.offeringId })
    .from(s.gradeSheets)
    .where(and(eq(s.gradeSheets.id, sheetId), eq(s.gradeSheets.tenantId, viewer.tenantId)))
    .for("update");
  const [fee] = sheet
    ? await tx
        .select({ id: s.recursoFees.id, invoiceId: s.recursoFees.invoiceId })
        .from(s.recursoFees)
        .where(and(eq(s.recursoFees.gradeSheetId, sheetId), eq(s.recursoFees.studentId, who.id), isNull(s.recursoFees.withdrawnAt)))
    : [];
  if (!sheet || sheet.epoch === "normal") throw new RecursoFeeError("Exame não encontrado.");
  const epoch = sheet.epoch as ResitEpoch;
  if (!fee) {
    const [gone] = await tx
      .select({ id: s.recursoFees.id })
      .from(s.recursoFees)
      .where(and(eq(s.recursoFees.gradeSheetId, sheetId), eq(s.recursoFees.studentId, who.id)));
    if (gone) throw new RecursoFeeError(`${reason ? `${who.name} já` : "Já"} desistiu deste exame.`);
    const [onPauta] = await tx
      .select({ id: s.grades.id })
      .from(s.grades)
      .where(and(eq(s.grades.gradeSheetId, sheetId), eq(s.grades.studentId, who.id)));
    throw new RecursoFeeError(onPauta ? "Sem taxa neste exame: não é preciso desistir, o docente lança a falta." : "Exame não encontrado.");
  }

  const [grade] = await tx
    .select({ id: s.grades.id, touched: touched() })
    .from(s.grades)
    .where(and(eq(s.grades.gradeSheetId, sheetId), eq(s.grades.studentId, who.id)));
  const [invoice] = await tx.select().from(s.invoices).where(eq(s.invoices.id, fee.invoiceId)).for("update");
  const start = (await examStart(tx, viewer.tenantId, [sheet.offeringId], epoch)).get(sheet.offeringId);
  const block = withdrawalBlock({ status: sheet.status, examStart: start, touched: grade?.touched ?? false, invoiceStatus: invoice.status }, now);
  if (block) throw new RecursoFeeError(`Já não é possível desistir: ${block.charAt(0).toLowerCase()}${block.slice(1)}`);
  const [{ paid }] = await tx
    .select({ paid: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number) })
    .from(s.payments)
    .where(and(eq(s.payments.invoiceId, invoice.id), eq(s.payments.status, "valida")));
  if (paid > 0 && paid < invoice.amountCents) throw new RecursoFeeError("Já foi paga parte da taxa: para desistir, acerte-a primeiro na Tesouraria.");

  const [t] = await tx
    .select({ name: s.disciplines.name, classCode: s.classGroups.code, lecturerUserId: s.lecturers.userId })
    .from(s.offerings)
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
    .where(eq(s.offerings.id, sheet.offeringId));
  const label = EPOCH_LABEL[epoch].toLowerCase();

  let fate: "anulada" | "paga" | "ja_anulada";
  if (invoice.status === "anulada") fate = "ja_anulada";
  else if (paid >= invoice.amountCents) fate = "paga";
  else {
    fate = "anulada";
    await tx
      .update(s.invoices)
      .set({ status: "anulada", cancelledAt: now, cancelledBy: viewer.userId, cancellationReason: `Desistência do exame da ${label} de ${t.name}` })
      .where(eq(s.invoices.id, invoice.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "factura.anulada",
        entityType: "factura",
        entityId: invoice.id,
        summary: `Anulou a cobrança ${invoice.reference} com a desistência ${reason ? `de ${who.name} ` : ""}do exame: ${invoice.description}, ${formatKz(invoice.amountCents)}`,
        metadata: { amountCents: invoice.amountCents, gradeSheetId: sheetId },
      },
      tx,
    );
  }

  if (grade) await tx.delete(s.grades).where(eq(s.grades.id, grade.id));
  await tx.update(s.recursoFees).set({ withdrawnAt: now, withdrawnBy: viewer.userId, withdrawalReason: reason }).where(eq(s.recursoFees.id, fee.id));
  if (epoch === "especial") {
    await tx
      .update(s.especialAdmissions)
      .set({ removedAt: now, removedBy: viewer.userId, removalReason: reason ?? "Desistência do estudante" })
      .where(and(eq(s.especialAdmissions.gradeSheetId, sheetId), eq(s.especialAdmissions.studentId, who.id), isNull(s.especialAdmissions.removedAt)));
  }
  // In the pauta's history: who left; "registada" when the Secretaria recorded it for them.
  await tx.insert(s.gradeAuditLog).values({
    tenantId: viewer.tenantId,
    gradeSheetId: sheetId,
    action: "desistencia",
    field: "estudante",
    oldValue: who.number,
    newValue: reason ? "registada" : null,
    actorUserId: viewer.userId,
  });
  const feeLine =
    fate === "anulada" ? ` A taxa ${invoice.reference} foi anulada.` : fate === "paga" ? ` A taxa ${invoice.reference}, já paga, não é devolvida.` : "";
  await tx.insert(s.notifications).values([
    ...(t.lecturerUserId
      ? [
          {
            tenantId: viewer.tenantId,
            userId: t.lecturerUserId,
            kind: "notas" as const,
            title: `Um estudante desistiu da ${label}: ${t.name}`,
            body: `${who.name} (${who.number}) já não faz o exame da ${label} (turma ${t.classCode}) e saiu da pauta.`,
            href: `/docente/pautas/${sheetId}`,
          },
        ]
      : []),
    ...(reason
      ? [
          {
            tenantId: viewer.tenantId,
            userId: who.userId,
            kind: "notas" as const,
            title: `Desistência registada: ${t.name}`,
            body: `A Secretaria registou a sua desistência do exame da ${label} de ${t.name}. Motivo: ${reason}.${feeLine}`,
            href: "/estudante/notas",
          },
        ]
      : []),
  ]);
  await recordAudit(
    {
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: `pauta.${epoch}_desistencia`,
      entityType: "pauta",
      entityId: sheetId,
      summary: `${reason ? `Registou a desistência de ${who.name} (${who.number})` : "Desistiu"} do exame da ${label} de ${t.name} (${t.classCode})${
        fate === "anulada" ? `; a taxa ${invoice.reference} foi anulada` : fate === "paga" ? `; a taxa ${invoice.reference} já estava paga e não é devolvida` : ""
      }${reason ? `. Motivo: ${reason}` : ""}`,
      metadata: { student: who.number, fee: fate },
    },
    tx,
  );
  return { discipline: t.name, epoch, fee: fate };
}

/**
 * The student withdraws from a recurso or época especial they were charged
 * for, before the exam starts and while the docente has entered nothing for
 * them. They leave the pauta (and the exam their timetable); an unpaid fee is
 * cancelled, one paid in full stays paid. The docente is told.
 */
export async function withdrawFromResit(viewer: Viewer, sheetId: string, now = new Date()) {
  const db = await getDb();
  const me = await studentOf(db, viewer);
  if (!/^[0-9a-f-]{36}$/i.test(sheetId)) throw new RecursoFeeError("Exame não encontrado.");
  return db.transaction((tx) => withdraw(tx, viewer, sheetId, me, null, now));
}

/** A resit pauta for the Secretaria: in its âmbito, with what the screens need. */
async function resitForStaff(db: DB, viewer: Viewer, sheetId: string) {
  if (!can(viewer, "pautas.validar")) throw new RecursoFeeError("Sem permissão.");
  if (!/^[0-9a-f-]{36}$/i.test(sheetId)) throw new RecursoFeeError("Pauta não encontrada.");
  const [row] = await db
    .select({ epoch: s.gradeSheets.epoch, offeringId: s.gradeSheets.offeringId, courseId: s.disciplines.courseId })
    .from(s.gradeSheets)
    .innerJoin(s.offerings, eq(s.offerings.id, s.gradeSheets.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .where(and(eq(s.gradeSheets.id, sheetId), eq(s.gradeSheets.tenantId, viewer.tenantId)));
  if (!row) throw new RecursoFeeError("Pauta não encontrada.");
  if (!(await isCourseInScope(viewer, row.courseId, db))) throw new RecursoFeeError("Esta pauta está fora do seu âmbito.");
  if (row.epoch === "normal") throw new RecursoFeeError("A época normal não tem taxa de exame.");
  return { ...row, epoch: row.epoch as ResitEpoch };
}

/** A recurso pauta for the Secretaria (withdrawing and readmitting are the recurso's: the época especial removes and admits). */
async function recursoForStaff(db: DB, viewer: Viewer, sheetId: string) {
  const row = await resitForStaff(db, viewer, sheetId);
  if (row.epoch !== "recurso") throw new RecursoFeeError("Na época especial, retire o estudante da pauta com o motivo.");
  return row;
}

async function studentById(db: Reader, tenantId: string, studentId: string): Promise<Who> {
  if (!/^[0-9a-f-]{36}$/i.test(studentId)) throw new RecursoFeeError("Escolha o estudante.");
  const [row] = await db
    .select({ id: s.students.id, number: s.students.studentNumber, name: s.users.fullName, userId: s.students.userId })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, tenantId)));
  if (!row) throw new RecursoFeeError("Escolha o estudante.");
  return row;
}

/**
 * The Secretaria records a student's withdrawal from a recurso (asked for in
 * person, say), with the reason, on the same terms as the student's own. The
 * student and the docente are told.
 */
export async function withdrawForStudent(viewer: Viewer, sheetId: string, studentId: string, reasonInput: string, now = new Date()) {
  const db = await getDb();
  await recursoForStaff(db, viewer, sheetId);
  const reason = withdrawalReason(reasonInput);
  if ("error" in reason) throw new RecursoFeeError(reason.error);
  const who = await studentById(db, viewer.tenantId, studentId);
  const done = await db.transaction((tx) => withdraw(tx, viewer, sheetId, who, reason.value, now));
  return { ...done, name: who.name };
}

/**
 * The Secretaria admits again to a recurso a student who withdrew, while the
 * docente is still entering it and before the exam starts. Their line comes
 * back with the época normal's continuous grade; a fee they had paid is kept,
 * otherwise they are charged again. The student and the docente are told.
 */
export async function readmitToRecurso(viewer: Viewer, sheetId: string, studentId: string, now = new Date()) {
  const db = await getDb();
  const { offeringId } = await recursoForStaff(db, viewer, sheetId);
  const who = await studentById(db, viewer.tenantId, studentId);

  return db.transaction(async (tx) => {
    const [sheet] = await tx.select({ status: s.gradeSheets.status }).from(s.gradeSheets).where(eq(s.gradeSheets.id, sheetId)).for("update");
    if (sheet.status !== "rascunho" && sheet.status !== "devolvida") throw new RecursoFeeError("O docente já submeteu a pauta: já não se readmitem estudantes.");
    const start = (await examStart(tx, viewer.tenantId, [offeringId], "recurso")).get(offeringId);
    if (start && start <= now) throw new RecursoFeeError(`O exame começou a ${formatDate(start)}: já não se readmitem estudantes.`);
    const fees = await tx
      .select({ withdrawnAt: s.recursoFees.withdrawnAt })
      .from(s.recursoFees)
      .where(and(eq(s.recursoFees.gradeSheetId, sheetId), eq(s.recursoFees.studentId, who.id)));
    if (!fees.length) throw new RecursoFeeError(`${who.name} não desistiu deste recurso.`);
    if (fees.some((f) => !f.withdrawnAt)) throw new RecursoFeeError(`${who.name} já está na pauta.`);

    const [normal] = await tx
      .select({ continuous: s.grades.continuous })
      .from(s.grades)
      .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
      .where(and(eq(s.gradeSheets.offeringId, offeringId), eq(s.gradeSheets.epoch, "normal"), eq(s.grades.studentId, who.id)));
    const [line] = await tx
      .insert(s.grades)
      .values({ tenantId: viewer.tenantId, gradeSheetId: sheetId, studentId: who.id, continuous: normal?.continuous ?? null, result: "pendente" })
      .onConflictDoNothing()
      .returning({ id: s.grades.id });
    if (!line) throw new RecursoFeeError(`${who.name} já está na pauta.`);

    const [t] = await tx
      .select({ name: s.disciplines.name, classCode: s.classGroups.code, lecturerUserId: s.lecturers.userId })
      .from(s.offerings)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
      .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
      .leftJoin(s.lecturers, eq(s.lecturers.id, s.offerings.lecturerId))
      .where(eq(s.offerings.id, offeringId));
    const fee = (
      await chargeResitFees(tx, {
        tenantId: viewer.tenantId,
        sheetId,
        offeringId,
        epoch: "recurso",
        label: `${t.name} (${t.classCode})`,
        students: [{ studentId: who.id, number: who.number }],
        now,
      })
    ).get(who.id);
    await tx.insert(s.gradeAuditLog).values({
      tenantId: viewer.tenantId,
      gradeSheetId: sheetId,
      action: "readmissao",
      field: "estudante",
      newValue: who.number,
      actorUserId: viewer.userId,
    });
    await tx.insert(s.notifications).values([
      {
        tenantId: viewer.tenantId,
        userId: who.userId,
        kind: "notas" as const,
        title: `De novo na época de recurso: ${t.name}`,
        body: `A Secretaria voltou a admiti-lo(a) ao exame de recurso de ${t.name}.${fee ? ` ${feeNotice("recurso", fee)}` : ""}`,
        href: fee && !isExempt(fee) ? "/estudante/notas" : "/estudante/horario",
      },
      ...(t.lecturerUserId
        ? [
            {
              tenantId: viewer.tenantId,
              userId: t.lecturerUserId,
              kind: "notas" as const,
              title: `Um estudante voltou à época de recurso: ${t.name}`,
              body: `${who.name} (${who.number}) foi admitido(a) de novo ao exame de recurso (turma ${t.classCode}).`,
              href: `/docente/pautas/${sheetId}`,
            },
          ]
        : []),
    ]);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "pauta.recurso_readmitido",
        entityType: "pauta",
        entityId: sheetId,
        summary: `Voltou a admitir ${who.name} (${who.number}) ao exame de recurso de ${t.name} (${t.classCode})${
          feeAuditNote(fee, "nova taxa")
        }`,
        metadata: { student: who.number },
      },
      tx,
    );
    return { name: who.name, fee: fee ?? null };
  });
}

/**
 * The Secretaria takes a student off an época especial pauta (see
 * removeFromEspecial), inside its transaction: their fee, if any, is settled
 * as on a withdrawal. Returns what happened to it.
 */
export async function releaseEspecialFee(tx: Tx, viewer: Viewer, sheetId: string, who: { id: string; name: string }, reason: string, now: Date) {
  const [fee] = await tx
    .select({ id: s.recursoFees.id, invoice: s.invoices })
    .from(s.recursoFees)
    .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
    .where(and(eq(s.recursoFees.gradeSheetId, sheetId), eq(s.recursoFees.studentId, who.id), isNull(s.recursoFees.withdrawnAt)))
    .for("update");
  if (!fee) return null;
  const invoice = fee.invoice;
  const [{ paid }] = await tx
    .select({ paid: sql<number>`coalesce(sum(${s.payments.amountCents}), 0)::bigint`.mapWith(Number) })
    .from(s.payments)
    .where(and(eq(s.payments.invoiceId, invoice.id), eq(s.payments.status, "valida")));
  if (paid > 0 && paid < invoice.amountCents) {
    throw new RecursoFeeError(`${who.name} já pagou parte da taxa da época especial: acerte-a primeiro na Tesouraria.`);
  }
  const fate: "anulada" | "paga" | "ja_anulada" = invoice.status === "anulada" ? "ja_anulada" : paid >= invoice.amountCents ? "paga" : "anulada";
  if (fate === "anulada") {
    await tx
      .update(s.invoices)
      .set({ status: "anulada", cancelledAt: now, cancelledBy: viewer.userId, cancellationReason: `Retirado(a) da época especial: ${reason}` })
      .where(eq(s.invoices.id, invoice.id));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "factura.anulada",
        entityType: "factura",
        entityId: invoice.id,
        summary: `Anulou a cobrança ${invoice.reference} ao retirar ${who.name} da época especial: ${invoice.description}, ${formatKz(invoice.amountCents)}`,
        metadata: { amountCents: invoice.amountCents, gradeSheetId: sheetId },
      },
      tx,
    );
  }
  await tx.update(s.recursoFees).set({ withdrawnAt: now, withdrawnBy: viewer.userId, withdrawalReason: reason }).where(eq(s.recursoFees.id, fee.id));
  return { fate, reference: invoice.reference };
}

/**
 * Waive a fee inside a transaction: the charge, still unpaid, is cancelled
 * with the reason, the line marked exempt, and the Tesouraria's log records
 * it. The caller has locked the line and checked nothing was paid.
 */
async function waive(
  tx: Tx,
  viewer: Viewer,
  fee: { id: string; invoice: typeof s.invoices.$inferSelect },
  reason: string,
  context: { sheetId: string; whose: string },
  now: Date,
) {
  await tx
    .update(s.invoices)
    .set({ status: "anulada", cancelledAt: now, cancelledBy: viewer.userId, cancellationReason: `Isenção: ${reason}` })
    .where(eq(s.invoices.id, fee.invoice.id));
  await tx.update(s.recursoFees).set({ exemptedAt: now, exemptedBy: viewer.userId, exemptionReason: reason }).where(eq(s.recursoFees.id, fee.id));
  await recordAudit(
    {
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: "factura.anulada",
      entityType: "factura",
      entityId: fee.invoice.id,
      summary: `Anulou a cobrança ${fee.invoice.reference} ao isentar ${context.whose} da taxa: ${fee.invoice.description}, ${formatKz(fee.invoice.amountCents)}. Motivo: ${reason}`,
      metadata: { amountCents: fee.invoice.amountCents, gradeSheetId: context.sheetId },
    },
    tx,
  );
}

/**
 * The Secretaria waives one student's unpaid fee on a resit pauta not yet
 * published, with the reason the student is told. Refused once anything has
 * been paid (no refunds; a part payment is settled at the Tesouraria first).
 * The waiver holds if the student withdraws and is admitted again.
 */
export async function waiveResitFee(viewer: Viewer, sheetId: string, studentId: string, reasonInput: string, now = new Date()) {
  const db = await getDb();
  const { epoch, offeringId } = await resitForStaff(db, viewer, sheetId);
  const reason = exemptionReason(reasonInput);
  if ("error" in reason) throw new RecursoFeeError(reason.error);
  const who = await studentById(db, viewer.tenantId, studentId);

  return db.transaction(async (tx) => {
    const [sheet] = await tx.select({ status: s.gradeSheets.status }).from(s.gradeSheets).where(eq(s.gradeSheets.id, sheetId)).for("update");
    if (sheet.status === "publicada") throw new RecursoFeeError("A pauta já foi publicada: a taxa já não se isenta aqui; a Tesouraria pode anulá-la.");
    const [fee] = await tx
      .select({ id: s.recursoFees.id, invoice: s.invoices })
      .from(s.recursoFees)
      .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
      .where(and(eq(s.recursoFees.gradeSheetId, sheetId), eq(s.recursoFees.studentId, who.id), isNull(s.recursoFees.withdrawnAt)))
      .for("update");
    if (!fee) throw new RecursoFeeError(`${who.name} não tem taxa nesta pauta.`);
    if (fee.invoice.status === "paga") throw new RecursoFeeError(`${who.name} já pagou a taxa: não há devoluções.`);
    if (fee.invoice.status === "parcial") throw new RecursoFeeError(`${who.name} já pagou parte da taxa: acerte-a primeiro na Tesouraria.`);
    if (fee.invoice.status === "anulada") throw new RecursoFeeError(`A taxa de ${who.name} já não está por pagar.`);

    const [t] = await tx
      .select({ name: s.disciplines.name, classCode: s.classGroups.code })
      .from(s.offerings)
      .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
      .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
      .where(eq(s.offerings.id, offeringId));
    const label = EPOCH_LABEL[epoch].toLowerCase();
    await waive(tx, viewer, fee, reason.value, { sheetId, whose: who.name }, now);
    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: who.userId,
      kind: "notas",
      title: `Taxa isenta: ${t.name}`,
      body: `A Secretaria isentou-o(a) da ${RESIT_FEE_NAME[epoch]} do exame da ${label} de ${t.name} (referência ${fee.invoice.reference}): já não tem de a pagar. Motivo: ${reason.value}.`,
      href: "/estudante/notas",
    });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: `pauta.${epoch}_taxa_isenta`,
        entityType: "pauta",
        entityId: sheetId,
        summary: `Isentou ${who.name} (${who.number}) da ${RESIT_FEE_NAME[epoch]} ${fee.invoice.reference} na ${label} de ${t.name} (${t.classCode}). Motivo: ${reason.value}`,
        metadata: { student: who.number, reference: fee.invoice.reference },
      },
      tx,
    );
    return { name: who.name, reference: fee.invoice.reference };
  });
}

/**
 * The Secretaria exempts a student from the resit fees for good, on their
 * record, with a reason (or ends the exemption, with null). From then on
 * they aren't charged when admitted; on granting, their unpaid charges on
 * resit pautas not yet published are waived with the same reason. Ending it
 * charges nothing back. The student is told either way.
 */
export async function setResitFeeExemption(viewer: Viewer, studentId: string, reasonInput: string | null, now = new Date()) {
  if (!can(viewer, "estudantes.registar")) throw new RecursoFeeError("Só a Secretaria isenta estudantes das taxas.");
  const reason = reasonInput === null ? null : exemptionReason(reasonInput);
  if (reason && "error" in reason) throw new RecursoFeeError(reason.error);
  const db = await getDb();
  const who = await studentById(db, viewer.tenantId, studentId);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ courseId: s.students.courseId, current: s.students.resitFeeExemption })
      .from(s.students)
      .where(eq(s.students.id, who.id))
      .for("update");
    if (!(await isCourseInScope(viewer, row.courseId, tx as unknown as DB))) throw new RecursoFeeError("Este estudante está fora do seu âmbito.");
    const value = reason ? reason.value : null;
    if (row.current === value) return { changed: false, waived: [] as string[] };
    if (value === null) {
      await tx.update(s.students).set({ resitFeeExemption: null, resitFeeExemptBy: null, resitFeeExemptAt: null }).where(eq(s.students.id, who.id));
    } else {
      await tx.update(s.students).set({ resitFeeExemption: value, resitFeeExemptBy: viewer.userId, resitFeeExemptAt: now }).where(eq(s.students.id, who.id));
    }

    // Granting it waives what they still owe on resits not yet published.
    const open =
      value === null || row.current !== null
        ? []
        : await tx
            .select({ id: s.recursoFees.id, sheetId: s.recursoFees.gradeSheetId, invoice: s.invoices })
            .from(s.recursoFees)
            .innerJoin(s.invoices, eq(s.invoices.id, s.recursoFees.invoiceId))
            .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.recursoFees.gradeSheetId))
            .where(
              and(
                eq(s.recursoFees.studentId, who.id),
                isNull(s.recursoFees.withdrawnAt),
                eq(s.invoices.status, "pendente"),
                ne(s.gradeSheets.status, "publicada"),
              ),
            )
            .for("update", { of: [s.recursoFees, s.invoices] });
    for (const fee of open) await waive(tx, viewer, fee, value!, { sheetId: fee.sheetId, whose: who.name }, now);
    const waived = open.map((f) => f.invoice.reference);

    await tx.insert(s.notifications).values({
      tenantId: viewer.tenantId,
      userId: who.userId,
      kind: "notas",
      title: value ? "Isento(a) das taxas de exame" : "Isenção das taxas de exame terminada",
      body: value
        ? `A Secretaria isentou-o(a) das taxas de recurso e da época especial. Motivo: ${value}.${
            waived.length ? ` ${waived.length === 1 ? "A taxa" : "As taxas"} ${waived.join(", ")} já não ${waived.length === 1 ? "tem" : "têm"} de ser ${waived.length === 1 ? "paga" : "pagas"}.` : ""
          }`
        : "A Secretaria terminou a sua isenção das taxas de recurso e da época especial: nas próximas admissões, as taxas são cobradas. As já isentas continuam isentas.",
      href: "/estudante/notas",
    });
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: value ? "estudante.isencao_taxas" : "estudante.isencao_terminada",
        entityType: "estudante",
        entityId: who.id,
        summary: value
          ? `${row.current ? "Mudou o motivo da isenção" : "Isentou"} ${who.name} (${who.number}) das taxas de recurso e da época especial. Motivo: ${value}${
              waived.length ? `; ${waived.length === 1 ? "isentou a taxa" : "isentou as taxas"} ${waived.join(", ")}` : ""
            }`
          : `Terminou a isenção de ${who.name} (${who.number}) das taxas de recurso e da época especial (era: ${row.current})`,
        metadata: { student: who.number, ...(waived.length ? { waived } : {}) },
      },
      tx,
    );
    return { changed: true, waived };
  });
}

/** A student's exemption from the resit fees, for their record: why, by whom, since when; null when they pay them. */
export async function resitFeeExemptionOf(viewer: Viewer, studentId: string) {
  if (!can(viewer, "estudantes.registar")) return null;
  const db = await getDb();
  const granter = alias(s.users, "granter");
  const [row] = await db
    .select({ reason: s.students.resitFeeExemption, at: s.students.resitFeeExemptAt, by: granter.fullName })
    .from(s.students)
    .leftJoin(granter, eq(granter.id, s.students.resitFeeExemptBy))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)));
  return row?.reason ? { reason: row.reason, at: row.at!, by: row.by } : null;
}

/** The students exempt from the resit fees, in the viewer's âmbito: for the Secretaria and the Tesouraria. */
export async function listResitFeeExemptions(viewer: Viewer) {
  if (!can(viewer, "estudantes.registar") && !can(viewer, "propinas.editar")) return [];
  const db = await getDb();
  const granter = alias(s.users, "granter");
  return db
    .select({
      studentId: s.students.id,
      name: s.users.fullName,
      number: s.students.studentNumber,
      course: s.courses.name,
      reason: s.students.resitFeeExemption,
      at: s.students.resitFeeExemptAt,
      by: granter.fullName,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(granter, eq(granter.id, s.students.resitFeeExemptBy))
    .where(and(eq(s.students.tenantId, viewer.tenantId), isNotNull(s.students.resitFeeExemption), courseInScope(viewer, s.students.courseId)))
    .orderBy(asc(s.users.fullName))
    .then((rows) => rows.map((r) => ({ ...r, reason: r.reason!, at: r.at! })));
}
