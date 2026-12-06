import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { addDays } from "@/lib/attendance";
import { formatKz, todayInLuanda } from "@/lib/locale";
import {
  admitToEspecial,
  getEspecialAdmissions,
  getResitOptions,
  getSheetDetail,
  openResitSheet,
  removeFromEspecial,
  saveGrades,
  submitSheet,
} from "./grade-workflow";
import { recordPayment, reversePayment } from "./finance";
import {
  getMyResits,
  listResitFeeExemptions,
  owedOn,
  readmitToRecurso,
  resitFeeExemptionOf,
  setResitFeeExemption,
  waiveResitFee,
  withdrawForStudent,
  withdrawFromResit,
} from "./recurso-fees";

/**
 * The exam fees of the resits, against the seeded demo university (2 500 Kz
 * for a recurso, 2 000 Kz for the época especial). In Estruturas de Dados e
 * Algoritmos (EI201, published in the seed) three students are set to fail or
 * miss the exam: the demo student, one who missed it and one more who failed.
 * The recurso exam is set three days ahead.
 */

let reviewer: Viewer;
let lecturer: Viewer; // Joaquim Lutonda teaches EI201
let tesouraria: Viewer;
let student: Viewer;
let missedViewer: Viewer;
let thirdViewer: Viewer;
let passedViewer: Viewer;
let normalId: string;
let offeringId: string;
let failed: string;
let missed: string;
let third: string;
let passed: string;
let examStart: Date;
let recursoId: string;
let missedPartPayment: string;

async function viewerWhere(cond: ReturnType<typeof eq>): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(cond);
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants };
}

/** A student's fee on a pauta: the one in force, else the latest withdrawn. */
async function feeOf(studentId: string, sheetId = recursoId) {
  const db = await getDb();
  const rows = await db
    .select({ fee: schema.recursoFees, invoice: schema.invoices })
    .from(schema.recursoFees)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.recursoFees.invoiceId))
    .where(and(eq(schema.recursoFees.gradeSheetId, sheetId), eq(schema.recursoFees.studentId, studentId)));
  return rows.find((r) => !r.fee.withdrawnAt) ?? rows.sort((a, b) => b.fee.withdrawnAt!.getTime() - a.fee.withdrawnAt!.getTime())[0];
}

async function setSettings(values: Record<string, unknown>) {
  const db = await getDb();
  const [inst] = await db.select().from(schema.institutions).where(eq(schema.institutions.id, reviewer.tenantId));
  await db
    .update(schema.institutions)
    .set({ settings: { ...inst.settings, ...values } })
    .where(eq(schema.institutions.id, reviewer.tenantId));
}

async function notesOf(userId: string, title: string) {
  const db = await getDb();
  return db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), like(schema.notifications.title, `${title}%`)));
}

beforeAll(async () => {
  const db = await getDb();
  reviewer = await viewerWhere(eq(schema.users.email, "academico@unipalanca.test"));
  lecturer = await viewerWhere(eq(schema.users.email, "joaquim.lutonda@unipalanca.test"));
  tesouraria = await viewerWhere(eq(schema.users.email, "tesouraria@unipalanca.test"));
  student = await viewerWhere(eq(schema.users.email, "estudante@unipalanca.test"));
  const [sheet] = await db
    .select({ id: schema.gradeSheets.id, offeringId: schema.gradeSheets.offeringId })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, "EI201"), eq(schema.gradeSheets.epoch, "normal"), eq(schema.gradeSheets.status, "publicada")));
  normalId = sheet.id;
  offeringId = sheet.offeringId;

  const [me] = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.userId, student.userId));
  const rows = await db
    .select({ studentId: schema.grades.studentId, userId: schema.students.userId })
    .from(schema.grades)
    .innerJoin(schema.students, eq(schema.students.id, schema.grades.studentId))
    .where(eq(schema.grades.gradeSheetId, normalId));
  failed = me.id;
  const others = rows.filter((r) => r.studentId !== me.id);
  missed = others[0].studentId;
  third = others[1].studentId;
  passed = others[2].studentId;
  missedViewer = await viewerWhere(eq(schema.users.id, others[0].userId));
  thirdViewer = await viewerWhere(eq(schema.users.id, others[1].userId));
  passedViewer = await viewerWhere(eq(schema.users.id, others[2].userId));
  const set = (studentId: string, values: Partial<typeof schema.grades.$inferInsert>) =>
    db.update(schema.grades).set(values).where(and(eq(schema.grades.gradeSheetId, normalId), eq(schema.grades.studentId, studentId)));
  await set(failed, { continuous: 8, exam: 7, examAbsent: false, final: 8, result: "reprovado" });
  await set(missed, { continuous: 12, exam: null, examAbsent: true, final: 12, result: "faltou" });
  await set(third, { continuous: 9, exam: 6, examAbsent: false, final: 8, result: "reprovado" });
  for (const r of others.slice(2)) await set(r.studentId, { continuous: 15, exam: 15, examAbsent: false, final: 15, result: "aprovado" });

  examStart = new Date(`${addDays(todayInLuanda(), 3)}T09:00:00+01:00`);
  await db.insert(schema.examSessions).values({ tenantId: reviewer.tenantId, offeringId, kind: "exame", epoch: "recurso", startsAt: examStart });
});

describe("taxa de recurso", () => {
  it("is charged to each admitted student when the recurso opens, due the day before the exam", async () => {
    const options = await getResitOptions(reviewer, normalId);
    expect(options?.recurso.feeCents).toBe(2_500_00);
    expect(options?.especial.feeCents).toBe(2_000_00);
    recursoId = await openResitSheet(reviewer, normalId, "recurso");

    const fee = await feeOf(failed);
    expect(fee.invoice).toMatchObject({ kind: "emolumento", amountCents: 2_500_00, status: "pendente", dueDate: addDays(todayInLuanda(), 2) });
    expect(fee.invoice.description).toMatch(/^Exame de recurso — Estruturas de Dados e Algoritmos \(/);
    expect(fee.invoice.reference).toMatch(/^R20250147[0-9A-F]{6}$/);
    for (const id of [missed, third]) expect((await feeOf(id)).invoice.amountCents).toBe(2_500_00);

    const [note] = await notesOf(student.userId, "Admitido(a) à época de recurso");
    expect(note.href).toBe("/estudante/notas");
    expect(note.body).toContain(`Taxa de recurso: ${formatKz(2_500_00)}, referência ${fee.invoice.reference}`);
    const db = await getDb();
    const [opened] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, recursoId)));
    expect(opened.summary).toMatch(/com 3 estudantes; taxa de recurso de 2\s500,00\sKz cada$/);

    // Both pautas know where each fee stands; the student sees it with the exam date.
    const review = await getSheetDetail(reviewer, recursoId);
    expect(review.resitFees?.fees.get(failed)).toMatchObject({ state: "por_pagar", reference: fee.invoice.reference });
    expect(review.resitFees?.required).toBe(false);
    expect(review.resitFees?.withdrawable).toHaveLength(3);
    expect((await getSheetDetail(lecturer, recursoId)).resitFees?.fees.size).toBe(3);
    const [mine] = await getMyResits(student);
    expect(mine).toMatchObject({ sheetId: recursoId, epoch: "recurso", discipline: "Estruturas de Dados e Algoritmos", blocked: null, withdrawnAt: null });
    expect(mine.examStart?.getTime()).toBe(examStart.getTime());
    expect(mine.fee.state).toBe("por_pagar");
  });

  it("shows as paid once the Tesouraria records it; one paid in part keeps the student from withdrawing", async () => {
    await recordPayment(tesouraria, { invoiceId: (await feeOf(third)).invoice.id, amountCents: 2_500_00, method: "numerario" });
    expect((await getSheetDetail(reviewer, recursoId)).resitFees?.fees.get(third)?.state).toBe("paga");

    ({ paymentId: missedPartPayment } = await recordPayment(tesouraria, {
      invoiceId: (await feeOf(missed)).invoice.id,
      amountCents: 1_000_00,
      method: "numerario",
    }));
    await expect(withdrawFromResit(missedViewer, recursoId)).rejects.toThrow(/paga parte da taxa/);
    expect((await getMyResits(missedViewer))[0].blocked).toMatch(/parte da taxa/);
    expect((await getSheetDetail(reviewer, recursoId)).resitFees?.withdrawable.map((w) => w.studentId)).not.toContain(missed);
  });

  it("lets a student who won't sit the exam withdraw: off the pauta, the unpaid fee cancelled, the docente told", async () => {
    await expect(withdrawFromResit(reviewer, recursoId)).rejects.toThrow(/Só o estudante/);
    await expect(withdrawFromResit(passedViewer, recursoId)).rejects.toThrow(/não encontrado/);

    expect(await withdrawFromResit(student, recursoId)).toEqual({ discipline: "Estruturas de Dados e Algoritmos", epoch: "recurso", fee: "anulada" });
    const { fee, invoice } = await feeOf(failed);
    expect(fee).toMatchObject({ withdrawnBy: student.userId, withdrawalReason: null });
    expect(invoice).toMatchObject({ status: "anulada", cancelledBy: student.userId });
    expect(invoice.cancellationReason).toBe("Desistência do exame da época de recurso de Estruturas de Dados e Algoritmos");

    const detail = await getSheetDetail(reviewer, recursoId);
    expect(detail.roster.map((r) => r.studentId)).not.toContain(failed);
    expect(detail.resitFees?.fees.has(failed)).toBe(false);
    expect(detail.resitFees?.withdrawn).toEqual([
      expect.objectContaining({ studentId: failed, number: "20250147", state: "anulada", withdrawnBy: null, reason: null, readmittable: true }),
    ]);
    expect(detail.audit[0].entry).toMatchObject({ action: "desistencia", oldValue: "20250147", newValue: null, actorUserId: student.userId });
    expect((await getMyResits(student))[0]).toMatchObject({ withdrawnByStaff: false, blocked: null });
    expect((await getMyResits(student))[0].withdrawnAt).toBeInstanceOf(Date);
    await expect(withdrawFromResit(student, recursoId)).rejects.toThrow(/Já desistiu/);
    await expect(saveGrades(lecturer, recursoId, [{ studentId: failed, continuous: 8, exam: 12, examAbsent: false }], "")).rejects.toThrow(/não admitido/);

    const [told] = await notesOf(lecturer.userId, "Um estudante desistiu da época de recurso");
    expect(told.body).toMatch(/\(20250147\) já não faz o exame/);
    const db = await getDb();
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pauta.recurso_desistencia"));
    expect(log.summary).toMatch(/^Desistiu do exame da época de recurso de Estruturas de Dados e Algoritmos \(.+\); a taxa R20250147[0-9A-F]{6} foi anulada$/);
    expect(await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "factura.anulada"), eq(schema.auditLog.entityId, invoice.id)))).toHaveLength(1);
  });

  it("keeps a fee paid in full when the student withdraws: no refunds", async () => {
    expect(await withdrawFromResit(thirdViewer, recursoId)).toMatchObject({ fee: "paga" });
    expect((await feeOf(third)).invoice.status).toBe("paga");
  });

  it("lets the Secretaria admit a withdrawn student again: a paid fee still counts, a cancelled one is charged anew", async () => {
    await expect(readmitToRecurso(lecturer, recursoId, third)).rejects.toThrow(/Sem permissão/);
    const paidBefore = (await feeOf(third)).invoice;
    expect(await readmitToRecurso(reviewer, recursoId, third)).toMatchObject({ fee: { reused: true, reference: paidBefore.reference } });
    expect((await feeOf(third)).invoice.id).toBe(paidBefore.id);
    await expect(readmitToRecurso(reviewer, recursoId, third)).rejects.toThrow(/já está na pauta/);
    await expect(readmitToRecurso(reviewer, recursoId, passed)).rejects.toThrow(/não desistiu/);

    const cancelled = (await feeOf(failed)).invoice;
    const again = await readmitToRecurso(reviewer, recursoId, failed);
    expect(again.fee).toMatchObject({ reused: false, amountCents: 2_500_00 });
    const fresh = again.fee as { reference: string };
    expect(fresh.reference).not.toBe(cancelled.reference);
    expect((await feeOf(failed)).invoice.status).toBe("pendente");

    const detail = await getSheetDetail(reviewer, recursoId);
    expect(detail.roster.find((r) => r.studentId === failed)?.grade?.continuous).toBe(8); // the época normal's, again
    expect(detail.resitFees?.withdrawn).toEqual([]);
    expect(detail.resitFees?.withdrawable.map((w) => w.studentId)).toContain(failed); // being admitted again isn't the docente entering anything
    expect(detail.audit[0].entry).toMatchObject({ action: "readmissao", newValue: "20250147", actorUserId: reviewer.userId });
    const [back] = await notesOf(student.userId, "De novo na época de recurso");
    expect(back.body).toContain(`referência ${fresh.reference}`);
    expect((await notesOf(thirdViewer.userId, "De novo na época de recurso"))[0].body).toMatch(/que já pagou .* continua a valer/);
    expect(await notesOf(lecturer.userId, "Um estudante voltou à época de recurso")).toHaveLength(2);
  });

  it("lets the Secretaria record a student's withdrawal, with the reason the student is told", async () => {
    await expect(withdrawForStudent(lecturer, recursoId, failed, "Pediu na Secretaria")).rejects.toThrow(/Sem permissão/);
    await expect(withdrawForStudent(reviewer, recursoId, failed, "não")).rejects.toThrow(/pelo menos 5/);
    expect(await withdrawForStudent(reviewer, recursoId, failed, "  Pediu-a   pessoalmente na Secretaria ")).toMatchObject({ fee: "anulada" });
    await expect(withdrawForStudent(reviewer, recursoId, failed, "Pediu na Secretaria")).rejects.toThrow(/já desistiu/);

    const { fee } = await feeOf(failed);
    expect(fee).toMatchObject({ withdrawnBy: reviewer.userId, withdrawalReason: "Pediu-a pessoalmente na Secretaria" });
    const detail = await getSheetDetail(reviewer, recursoId);
    expect(detail.resitFees?.withdrawn[0]).toMatchObject({ studentId: failed, withdrawnBy: reviewer.fullName, reason: "Pediu-a pessoalmente na Secretaria" });
    expect(detail.audit[0].entry).toMatchObject({ action: "desistencia", oldValue: "20250147", newValue: "registada" });
    const [told] = await notesOf(student.userId, "Desistência registada");
    expect(told.body).toMatch(/Motivo: Pediu-a pessoalmente na Secretaria\. A taxa R20250147[0-9A-F]{6} foi anulada\./);
    expect((await getMyResits(student))[0]).toMatchObject({ withdrawnByStaff: true });
  });

  it("when the university requires it, only an absence until the fee is paid, and no pauta with an unpaid exam", async () => {
    await setSettings({ resitFeeRequired: true });
    expect((await getSheetDetail(lecturer, recursoId)).resitFees?.required).toBe(true);
    await expect(saveGrades(lecturer, recursoId, [{ studentId: missed, continuous: 12, exam: 11, examAbsent: false }], "")).rejects.toThrow(
      new RegExp(`taxa de recurso ainda não está paga: ${missedViewer.fullName}\\. Só se lança o exame depois de pago`),
    );
    await saveGrades(lecturer, recursoId, [{ studentId: missed, continuous: 12, exam: null, examAbsent: true }], ""); // an absence is fine
    await saveGrades(lecturer, recursoId, [{ studentId: third, continuous: 9, exam: 13, examAbsent: false }], ""); // paid

    await recordPayment(tesouraria, { invoiceId: (await feeOf(missed)).invoice.id, amountCents: 1_500_00, method: "numerario" });
    await saveGrades(lecturer, recursoId, [{ studentId: missed, continuous: 12, exam: 11, examAbsent: false }], "Pagou a taxa e fez o exame");
    // A payment reversed later leaves an exam on an unpaid fee: the pauta isn't submitted.
    await reversePayment(tesouraria, missedPartPayment, "Talão em duplicado");
    expect((await feeOf(missed)).invoice.status).toBe("parcial");
    await expect(submitSheet(lecturer, recursoId)).rejects.toThrow(/taxa de recurso ainda não está paga/);
    await setSettings({ resitFeeRequired: false });
  });

  it("can't withdraw once the exam has started, the docente has entered it or the pauta is submitted", async () => {
    await expect(withdrawFromResit(thirdViewer, recursoId, new Date(examStart.getTime() + 60_000))).rejects.toThrow(/o exame começou a/);
    await expect(withdrawFromResit(thirdViewer, recursoId)).rejects.toThrow(/já lançou o exame/);
    await submitSheet(lecturer, recursoId);
    expect((await getMyResits(thirdViewer))[0].blocked).toBe("O docente já submeteu a pauta.");
    await expect(readmitToRecurso(reviewer, recursoId, failed)).rejects.toThrow(/já submeteu/);
    expect((await getSheetDetail(reviewer, recursoId)).resitFees?.withdrawn[0].readmittable).toBe(false);
  });
});

describe("taxa da época especial", () => {
  let especialId: string;

  it("is charged on admission; the student may withdraw, and is charged again when admitted anew", async () => {
    especialId = await openResitSheet(reviewer, normalId, "especial", [{ studentId: failed, reason: "finalista" }]);
    const first = await feeOf(failed, especialId);
    expect(first.invoice).toMatchObject({ amountCents: 2_000_00, status: "pendente" });
    expect(first.invoice.reference).toMatch(/^E20250147[0-9A-F]{6}$/);
    expect(first.invoice.description).toMatch(/^Exame da época especial — Estruturas de Dados e Algoritmos/);
    const [note] = await notesOf(student.userId, "Admitido(a) à época especial");
    expect(note.body).toMatch(/Motivo: finalista\. Taxa da época especial: 2\s000,00\sKz/);

    expect(await withdrawFromResit(student, especialId)).toMatchObject({ epoch: "especial", fee: "anulada" });
    const especial = await getEspecialAdmissions(reviewer, especialId);
    expect(especial?.removed).toEqual([expect.objectContaining({ studentId: failed, removalReason: "Desistência do estudante", removedBy: student.fullName })]);
    // The Secretaria's readmission is for the recurso; the época especial admits again from its own form.
    await expect(readmitToRecurso(reviewer, especialId, failed)).rejects.toThrow(/época especial/);
    await expect(withdrawForStudent(reviewer, especialId, failed, "Pediu na Secretaria")).rejects.toThrow(/época especial/);

    await admitToEspecial(reviewer, especialId, { studentId: failed, reason: "finalista" });
    const second = await feeOf(failed, especialId);
    expect(second.invoice.id).not.toBe(first.invoice.id);
    expect(second.invoice.status).toBe("pendente");
  });

  it("when the Secretaria takes a student off: an unpaid fee is cancelled, a paid one stays and counts again, one paid in part waits for the Tesouraria", async () => {
    await admitToEspecial(reviewer, especialId, { studentId: missed, reason: "doenca" });
    await recordPayment(tesouraria, { invoiceId: (await feeOf(failed, especialId)).invoice.id, amountCents: 2_000_00, method: "numerario" });
    await removeFromEspecial(reviewer, especialId, failed, "Admitida por engano");
    expect((await feeOf(failed, especialId)).invoice.status).toBe("paga");
    const [told] = await notesOf(student.userId, "Já não está na época especial");
    expect(told.body).toMatch(/já paga, não é devolvida/);

    await admitToEspecial(reviewer, especialId, { studentId: failed, reason: "finalista" });
    const back = await feeOf(failed, especialId);
    expect(back.fee.withdrawnAt).toBeNull();
    expect(back.invoice.status).toBe("paga"); // the same charge, still counted
    await recordPayment(tesouraria, { invoiceId: (await feeOf(missed, especialId)).invoice.id, amountCents: 500_00, method: "numerario" });
    await expect(removeFromEspecial(reviewer, especialId, missed, "Admitido por engano")).rejects.toThrow(/pagou parte da taxa da época especial/);
    await removeFromEspecial(reviewer, especialId, failed, "Admitida por engano outra vez");
    expect((await feeOf(failed, especialId)).fee.withdrawalReason).toBe("Admitida por engano outra vez");
  });

  it("can't be withdrawn from once the docente has entered anything, even an exam since cleared", async () => {
    await saveGrades(lecturer, especialId, [{ studentId: missed, continuous: 12, exam: 10, examAbsent: false }], "");
    await saveGrades(lecturer, especialId, [{ studentId: missed, continuous: 12, exam: null, examAbsent: false }], "Lançada na linha errada");
    await expect(withdrawFromResit(missedViewer, especialId)).rejects.toThrow(/já lançou o exame/);
  });

  it("lets the Secretaria waive an unpaid fee with a reason; the waiver outlives a withdrawal and a new admission", async () => {
    await admitToEspecial(reviewer, especialId, { studentId: third, reason: "doenca" });
    const charge = (await feeOf(third, especialId)).invoice;
    expect(charge.status).toBe("pendente");
    let fees = (await getSheetDetail(reviewer, especialId)).resitFees!;
    expect(fees.waivable.map((w) => w.studentId)).toEqual([third]); // the one paid in part isn't
    await expect(waiveResitFee(lecturer, especialId, third, "Bolseiro da instituição")).rejects.toThrow(/Sem permissão/);
    await expect(waiveResitFee(reviewer, especialId, third, "sim")).rejects.toThrow(/motivo da isenção/);
    await expect(waiveResitFee(reviewer, especialId, missed, "Bolseiro da instituição")).rejects.toThrow(/pagou parte da taxa/);
    await expect(waiveResitFee(reviewer, normalId, third, "Bolseiro da instituição")).rejects.toThrow(/época normal/);

    expect(await waiveResitFee(reviewer, especialId, third, "  Bolseiro   da instituição ")).toEqual({ name: thirdViewer.fullName, reference: charge.reference });
    const waived = await feeOf(third, especialId);
    expect(waived.invoice).toMatchObject({ status: "anulada", cancelledBy: reviewer.userId, cancellationReason: "Isenção: Bolseiro da instituição" });
    expect(waived.fee).toMatchObject({ exemptedBy: reviewer.userId, exemptionReason: "Bolseiro da instituição" });
    fees = (await getSheetDetail(reviewer, especialId)).resitFees!;
    expect(fees.fees.get(third)).toMatchObject({ state: "isenta", exemption: "Bolseiro da instituição" });
    expect(fees.waivable).toEqual([]);
    expect([...(await owedOn(await getDb(), especialId))]).not.toContain(third);
    await expect(waiveResitFee(reviewer, especialId, third, "Bolseiro da instituição")).rejects.toThrow(/já não está por pagar/);
    const [told] = await notesOf(thirdViewer.userId, "Taxa isenta");
    expect(told.body).toMatch(/isentou-o\(a\) da taxa da época especial .*Motivo: Bolseiro da instituição\./);
    const mine = (await getMyResits(thirdViewer)).find((r) => r.sheetId === especialId)!;
    expect(mine.fee).toMatchObject({ state: "isenta", exemption: "Bolseiro da instituição" });
    const db = await getDb();
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pauta.especial_taxa_isenta"));
    expect(log.summary).toMatch(/^Isentou .+ da taxa da época especial E\d{8}[0-9A-F]{6} na época especial de Estruturas de Dados e Algoritmos \(.+\)\. Motivo: Bolseiro da instituição$/);

    // Withdrawing leaves it cancelled; admitted again, the waiver still holds.
    expect(await withdrawFromResit(thirdViewer, especialId)).toMatchObject({ fee: "ja_anulada" });
    await admitToEspecial(reviewer, especialId, { studentId: third, reason: "doenca" });
    const back = await feeOf(third, especialId);
    expect(back.fee.withdrawnAt).toBeNull();
    expect(back.invoice.id).toBe(charge.id);
    expect(back.fee.exemptionReason).toBe("Bolseiro da instituição");
    expect((await notesOf(thirdViewer.userId, "Admitido(a) à época especial")).some((n) => /continua isenta/.test(n.body))).toBe(true);
  });
});

describe("a course's own fees", () => {
  it("override the university's: none for the recurso, another amount for the época especial", async () => {
    const db = await getDb();
    const [estatistica] = await db
      .select({ id: schema.gradeSheets.id, courseId: schema.disciplines.courseId, yearId: schema.semesters.academicYearId })
      .from(schema.gradeSheets)
      .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
      .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
      .innerJoin(schema.semesters, eq(schema.semesters.id, schema.offerings.semesterId))
      .where(and(eq(schema.disciplines.name, "Estatística"), eq(schema.gradeSheets.epoch, "normal"), eq(schema.gradeSheets.status, "publicada")));
    const updated = await db
      .update(schema.feePlans)
      .set({ recursoFeeCents: 0, especialFeeCents: 1_500_00 })
      .where(and(eq(schema.feePlans.courseId, estatistica.courseId), eq(schema.feePlans.academicYearId, estatistica.yearId)))
      .returning();
    expect(updated).toHaveLength(1);
    const options = await getResitOptions(reviewer, estatistica.id);
    expect(options?.recurso.feeCents).toBe(0);
    expect(options?.especial.feeCents).toBe(1_500_00);

    const id = await openResitSheet(reviewer, estatistica.id, "recurso");
    expect(await db.select().from(schema.recursoFees).where(eq(schema.recursoFees.gradeSheetId, id))).toEqual([]);
    expect((await getSheetDetail(reviewer, id)).resitFees).toMatchObject({ fees: new Map(), withdrawn: [], withdrawable: [] });
    const [opened] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, id)));
    expect(opened.summary).not.toContain("taxa");
  });
});

describe("exemption on the student's record", () => {
  it("leaves an exempt student uncharged, waives what they owe on pautas not published, and can end", async () => {
    const db = await getDb();
    const [estatistica] = await db
      .select({ id: schema.gradeSheets.id })
      .from(schema.gradeSheets)
      .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
      .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
      .where(and(eq(schema.disciplines.name, "Estatística"), eq(schema.gradeSheets.epoch, "normal"), eq(schema.gradeSheets.status, "publicada")));
    const options = await getResitOptions(reviewer, estatistica.id);
    const other = options!.especial.candidates.find((c) => c.studentId !== failed)!;
    const [otherUser] = await db.select({ userId: schema.students.userId }).from(schema.students).where(eq(schema.students.id, other.studentId));

    await expect(setResitFeeExemption(lecturer, failed, "Bolseira da instituição")).rejects.toThrow(/Só a Secretaria/);
    await expect(setResitFeeExemption(reviewer, failed, "x")).rejects.toThrow(/motivo da isenção/);
    expect(await setResitFeeExemption(reviewer, failed, "Bolseira da instituição")).toEqual({ changed: true, waived: [] });
    expect(await setResitFeeExemption(reviewer, failed, "Bolseira da instituição")).toEqual({ changed: false, waived: [] });
    expect(await resitFeeExemptionOf(reviewer, failed)).toMatchObject({ reason: "Bolseira da instituição", by: reviewer.fullName });
    expect((await listResitFeeExemptions(reviewer)).map((e) => e.number)).toEqual(["20250147"]);
    expect(await listResitFeeExemptions(lecturer)).toEqual([]);

    // Admitted to Estatística's época especial (1 500 Kz for this course): the other student is charged, she isn't.
    const especialId = await openResitSheet(reviewer, estatistica.id, "especial", [
      { studentId: failed, reason: "finalista" },
      { studentId: other.studentId, reason: "finalista" },
    ]);
    expect(await db.select().from(schema.recursoFees).where(and(eq(schema.recursoFees.gradeSheetId, especialId), eq(schema.recursoFees.studentId, failed)))).toEqual([]);
    expect((await feeOf(other.studentId, especialId)).invoice).toMatchObject({ amountCents: 1_500_00, status: "pendente" });
    const detail = await getSheetDetail(reviewer, especialId);
    expect(detail.resitFees?.exempt.get(failed)).toBe("Bolseira da instituição");
    const [opened] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, especialId)));
    expect(opened.summary).toMatch(/taxa da época especial de 1\s500,00\sKz cada \(1 isento no registo\)$/);
    const [note] = (await notesOf(student.userId, "Admitido(a) à época especial")).filter((n) => n.body.includes("Estatística"));
    expect(note.body).toContain("Está isento(a) da taxa da época especial.");
    expect(note.href).toBe("/estudante/horario");
    await expect(withdrawFromResit(student, especialId)).rejects.toThrow(/Sem taxa neste exame/);

    // Exempting the other student waives the charge they still owe.
    const owed = (await feeOf(other.studentId, especialId)).invoice;
    expect(await setResitFeeExemption(reviewer, other.studentId, "Filho(a) de funcionário")).toEqual({ changed: true, waived: [owed.reference] });
    expect((await feeOf(other.studentId, especialId)).invoice).toMatchObject({ status: "anulada", cancellationReason: "Isenção: Filho(a) de funcionário" });
    expect((await getSheetDetail(reviewer, especialId)).resitFees?.fees.get(other.studentId)?.state).toBe("isenta");
    const [told] = await notesOf(otherUser.userId, "Isento(a) das taxas de exame");
    expect(told.body).toContain(`A taxa ${owed.reference} já não tem de ser paga.`);
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "estudante.isencao_taxas"), eq(schema.auditLog.entityId, other.studentId)));
    expect(log.summary).toMatch(/Motivo: Filho\(a\) de funcionário; isentou a taxa E\d{8}[0-9A-F]{6}$/);

    // Ended: charged again from the next admission; what was waived stays waived.
    expect(await setResitFeeExemption(reviewer, other.studentId, null)).toEqual({ changed: true, waived: [] });
    expect(await resitFeeExemptionOf(reviewer, other.studentId)).toBeNull();
    expect((await feeOf(other.studentId, especialId)).invoice.status).toBe("anulada");
    expect((await notesOf(otherUser.userId, "Isenção das taxas de exame terminada"))).toHaveLength(1);
    expect((await listResitFeeExemptions(reviewer)).map((e) => e.number)).toEqual(["20250147"]);
  });
});
