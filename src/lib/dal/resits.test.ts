import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  admitToEspecial,
  getEspecialAdmissions,
  getResitOptions,
  getSheetDetail,
  openResitSheet,
  removeFromEspecial,
  publishSheet,
  saveGrades,
  submitSheet,
  validateSheet,
  WorkflowError,
} from "./grade-workflow";
import { getPublishedGrades } from "./student";

/**
 * Recurso and época especial, against the seeded demo university. Estruturas
 * de Dados e Algoritmos (EI201) is published in the seed; three students'
 * results are set here: the demo student failed, one missed the exam, one passed.
 */

let reviewer: Viewer;
let lecturer: Viewer; // Joaquim Lutonda teaches EI201
let student: Viewer;
let normalId: string;
let failed: string;
let missed: string;
let passed: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

beforeAll(async () => {
  const db = await getDb();
  reviewer = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("joaquim.lutonda@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const [sheet] = await db
    .select({ id: schema.gradeSheets.id })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, "EI201"), eq(schema.gradeSheets.epoch, "normal"), eq(schema.gradeSheets.status, "publicada")));
  normalId = sheet.id;

  const [me] = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.userId, student.userId));
  const rows = await db.select().from(schema.grades).where(eq(schema.grades.gradeSheetId, normalId));
  failed = me.id;
  const others = rows.filter((r) => r.studentId !== me.id);
  missed = others[0].studentId;
  passed = others[1].studentId;
  const set = (studentId: string, values: Partial<typeof schema.grades.$inferInsert>) =>
    db.update(schema.grades).set(values).where(and(eq(schema.grades.gradeSheetId, normalId), eq(schema.grades.studentId, studentId)));
  await set(failed, { continuous: 8, exam: 7, examAbsent: false, final: 8, result: "reprovado" });
  await set(missed, { continuous: 12, exam: null, examAbsent: true, final: 12, result: "faltou" });
  await set(passed, { continuous: 14, exam: 13, examAbsent: false, final: 14, result: "aprovado" });
  // Everyone else passed, so the lists below hold just these students.
  for (const r of others.slice(2)) await set(r.studentId, { continuous: 15, exam: 15, examAbsent: false, final: 15, result: "aprovado" });
});

describe("época de recurso", () => {
  let recursoId: string;

  it("admits whoever failed or missed the exam, and only the Área Académica opens it", async () => {
    const options = await getResitOptions(reviewer, normalId);
    expect(options?.recurso.sheet).toBeNull();
    expect(options?.recurso.admitted.map((a) => a.studentId).sort()).toEqual([failed, missed].sort());
    await expect(openResitSheet(lecturer, normalId, "recurso")).rejects.toThrow(/permissão/);

    recursoId = await openResitSheet(reviewer, normalId, "recurso");
    await expect(openResitSheet(reviewer, normalId, "recurso")).rejects.toThrow(/já foi aberta/);

    const detail = await getSheetDetail(reviewer, recursoId);
    expect(detail.sheet.epoch).toBe("recurso");
    expect(detail.roster.map((r) => r.studentId).sort()).toEqual([failed, missed].sort());
    expect(detail.roster.find((r) => r.studentId === failed)?.grade?.continuous).toBe(8); // carried over

    const db = await getDb();
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, student.userId));
    expect(notes.some((n) => n.title.startsWith("Admitido(a) à época de recurso"))).toBe(true);
    const [opened] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, recursoId)));
    expect(opened.summary).toMatch(/2 estudantes/);
  });

  it("takes only the exam, and only for the admitted students", async () => {
    await expect(saveGrades(lecturer, recursoId, [{ studentId: failed, continuous: 10, exam: 14, examAbsent: false }], "")).rejects.toThrow(
      /só se lança o exame/,
    );
    await expect(saveGrades(lecturer, recursoId, [{ studentId: passed, continuous: 14, exam: 16, examAbsent: false }], "")).rejects.toThrow(
      /não admitido/,
    );
    await saveGrades(
      lecturer,
      recursoId,
      [
        { studentId: failed, continuous: 8, exam: 14, examAbsent: false },
        { studentId: missed, continuous: 12, exam: 6, examAbsent: false },
      ],
      "",
    );
  });

  it("goes through submission, validation and publication; the student then sees the recurso result", async () => {
    await submitSheet(lecturer, recursoId);
    await validateSheet(reviewer, recursoId);
    await publishSheet(reviewer, recursoId);

    const db = await getDb();
    const rows = await db.select().from(schema.grades).where(eq(schema.grades.gradeSheetId, recursoId));
    expect(rows.find((r) => r.studentId === failed)).toMatchObject({ final: 14, result: "aprovado" }); // the exam is the final
    expect(rows.find((r) => r.studentId === missed)).toMatchObject({ final: 6, result: "reprovado" });

    const mine = (await getPublishedGrades({ ...student })).find((g) => g.disciplineCode === "EI201");
    expect(mine).toMatchObject({ epoch: "recurso", final: 14, result: "aprovado" });
  });
});

describe("época especial", () => {
  it("is for students the Secretaria chooses among those who have not passed yet", async () => {
    const options = await getResitOptions(reviewer, normalId);
    expect(options?.especial.candidates.map((c) => c.studentId)).toEqual([missed]); // failed the recurso too
    expect(options?.especial.candidates[0]).toMatchObject({ epoch: "recurso", result: "reprovado" });

    await expect(openResitSheet(reviewer, normalId, "especial", [])).rejects.toThrow(/Escolha os estudantes/);
    // Each one with the reason; "outro motivo" says which in the note.
    await expect(openResitSheet(reviewer, normalId, "especial", [{ studentId: missed, reason: "" }])).rejects.toThrow(/Indique o motivo .*Escolha o motivo/);
    await expect(openResitSheet(reviewer, normalId, "especial", [{ studentId: missed, reason: "outro", note: "" }])).rejects.toThrow(/explique na observação/);
    await expect(openResitSheet(reviewer, normalId, "especial", [{ studentId: passed, reason: "finalista" }])).rejects.toBeInstanceOf(WorkflowError);
    const id = await openResitSheet(reviewer, normalId, "especial", [{ studentId: missed, reason: "trabalhador_estudante" }]);
    const detail = await getSheetDetail(reviewer, id);
    expect(detail.roster.map((r) => r.studentId)).toEqual([missed]);

    const after = await getResitOptions(reviewer, normalId);
    expect(after?.especial.sheet?.id).toBe(id);
    expect(after?.especial.admitted.map((a) => a.studentId)).toEqual([missed]);

    // The reason is kept, told to the student, and in the activity log; the docente's view doesn't carry it.
    const kept = await getEspecialAdmissions(reviewer, id);
    expect(kept?.reasons.get(missed)).toMatchObject({ reason: "trabalhador_estudante", note: null, grantedBy: "Teresa Neto" });
    expect(await getEspecialAdmissions(lecturer, id)).toBeNull();
    const db = await getDb();
    const [st] = await db.select({ userId: schema.students.userId }).from(schema.students).where(eq(schema.students.id, missed));
    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, st.userId), eq(schema.notifications.title, "Admitido(a) à época especial: Estruturas de Dados e Algoritmos")));
    expect(note.body).toMatch(/Motivo: trabalhador-estudante\./);
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "pauta.aberta"), eq(schema.auditLog.entityId, id)));
    expect(log.summary).toMatch(/com 1 estudante \(1 × trabalhador-estudante\); taxa da época especial de 2\s000,00\sKz cada$/);
  });

  it("admits one more student while the docente is still entering it, with the reason", async () => {
    const db = await getDb();
    const especialId = (await getResitOptions(reviewer, normalId))!.especial.sheet!.id;
    expect((await getEspecialAdmissions(reviewer, especialId))?.addable).toEqual([]);

    // Another student turns out not to have passed: they may be admitted now.
    const rows = await db.select().from(schema.grades).where(eq(schema.grades.gradeSheetId, normalId));
    const late = rows.find((r) => ![failed, missed, passed].includes(r.studentId))!.studentId;
    await db
      .update(schema.grades)
      .set({ continuous: 9, exam: 6, final: 8, result: "reprovado" })
      .where(and(eq(schema.grades.gradeSheetId, normalId), eq(schema.grades.studentId, late)));
    expect((await getEspecialAdmissions(reviewer, especialId))?.addable.map((c) => c.studentId)).toEqual([late]);

    await expect(admitToEspecial(lecturer, especialId, { studentId: late, reason: "doenca" })).rejects.toThrow(/permissão/);
    await expect(admitToEspecial(reviewer, especialId, { studentId: passed, reason: "doenca" })).rejects.toThrow(/ainda não tiveram aprovação/);
    await expect(admitToEspecial(reviewer, especialId, { studentId: late, reason: "estatuto" })).rejects.toThrow(/explique/);
    await admitToEspecial(reviewer, especialId, { studentId: late, reason: "doenca", note: "Internamento de 3 semanas, atestado entregue" });
    await expect(admitToEspecial(reviewer, especialId, { studentId: late, reason: "doenca" })).rejects.toThrow(/ainda não estão na pauta/);

    const detail = await getSheetDetail(reviewer, especialId);
    expect(detail.roster.map((r) => r.studentId).sort()).toEqual([missed, late].sort());
    expect(detail.roster.find((r) => r.studentId === late)?.grade?.continuous).toBe(9); // carried from the época normal
    expect((await getEspecialAdmissions(reviewer, especialId))?.reasons.get(late)).toMatchObject({
      reason: "doenca",
      note: "Internamento de 3 semanas, atestado entregue",
    });
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pauta.especial_admitido"));
    expect(log.summary).toMatch(/à época especial de Estruturas de Dados e Algoritmos \(.+\): doença ou internamento; taxa E\d{8}[0-9A-F]{6} de 2\s000,00\sKz$/);
    const told = await db.select().from(schema.notifications).where(eq(schema.notifications.title, "Mais um estudante na época especial: Estruturas de Dados e Algoritmos"));
    expect(told[0].userId).toBe(lecturer.userId);

    // Not once the docente submitted it.
    await db.update(schema.gradeSheets).set({ status: "submetida" }).where(eq(schema.gradeSheets.id, especialId));
    const another = rows.find((r) => ![failed, missed, passed, late].includes(r.studentId))!.studentId;
    await expect(admitToEspecial(reviewer, especialId, { studentId: another, reason: "finalista" })).rejects.toThrow(/já foi submetida/);
    await db.update(schema.gradeSheets).set({ status: "rascunho" }).where(eq(schema.gradeSheets.id, especialId));
  });

  it("takes a student off with a reason before the exam is entered, never the last one, and may admit them again", async () => {
    const db = await getDb();
    const especialId = (await getResitOptions(reviewer, normalId))!.especial.sheet!.id;
    const onPauta = async () => (await db.select({ id: schema.grades.studentId }).from(schema.grades).where(eq(schema.grades.gradeSheetId, especialId))).map((g) => g.id);
    const before = await getEspecialAdmissions(reviewer, especialId);
    expect(before!.removable).toHaveLength(2);
    const late = before!.removable.map((r) => r.studentId).find((id) => id !== missed)!;

    await expect(removeFromEspecial(lecturer, especialId, late, "Admitido por engano")).rejects.toThrow(/permissão/);
    await expect(removeFromEspecial(reviewer, especialId, late, "")).rejects.toThrow(/Indique o motivo/);
    await expect(removeFromEspecial(reviewer, especialId, passed, "Admitido por engano")).rejects.toThrow(/não está nesta pauta/);
    const gone = await removeFromEspecial(reviewer, especialId, late, "Admitido por engano: já tinha aprovação noutra turma");
    expect(await onPauta()).toEqual([missed]);

    const after = await getEspecialAdmissions(reviewer, especialId);
    expect(after!.reasons.has(late)).toBe(false);
    expect(after!.removed).toEqual([
      expect.objectContaining({ studentId: late, removalReason: "Admitido por engano: já tinha aprovação noutra turma", removedBy: "Teresa Neto" }),
    ]);
    expect(after!.removable).toEqual([]); // the last one stays
    await expect(removeFromEspecial(reviewer, especialId, missed, "Desistiu do exame")).rejects.toThrow(/único estudante/);

    // The pauta's history says who left, not why; the student is told why, the docente only that they left.
    const detail = await getSheetDetail(lecturer, especialId);
    const entry = detail.audit.find((a) => a.entry.action === "remocao")!;
    expect(entry.entry).toMatchObject({ oldValue: gone.number, reason: null });
    const [st] = await db.select({ userId: schema.students.userId }).from(schema.students).where(eq(schema.students.id, late));
    const [toStudent] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, st.userId), eq(schema.notifications.title, "Já não está na época especial: Estruturas de Dados e Algoritmos")));
    expect(toStudent.body).toMatch(/Motivo: Admitido por engano/);
    const [toDocente] = await db.select().from(schema.notifications).where(eq(schema.notifications.title, "Um estudante saiu da época especial: Estruturas de Dados e Algoritmos"));
    expect(toDocente.userId).toBe(lecturer.userId);
    expect(toDocente.body).not.toMatch(/engano/);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pauta.especial_retirado"));
    expect(log.summary).toMatch(/Motivo: Admitido por engano/);

    // Admitted again; once the docente enters someone's exam, that student stays.
    expect(after!.addable.map((c) => c.studentId)).toContain(late);
    await admitToEspecial(reviewer, especialId, { studentId: late, reason: "finalista" });
    expect((await onPauta()).sort()).toEqual([missed, late].sort());
    await saveGrades(lecturer, especialId, [{ studentId: missed, continuous: 12, exam: 11, examAbsent: false }], "");
    expect((await getEspecialAdmissions(reviewer, especialId))!.removable.map((r) => r.studentId)).toEqual([late]);
    await expect(removeFromEspecial(reviewer, especialId, missed, "Desistiu do exame")).rejects.toThrow(/já lançou o exame/);
  });

  it("refuses, in the database too, a reason that needs a note without one", async () => {
    const db = await getDb();
    const especialId = (await getResitOptions(reviewer, normalId))!.especial.sheet!.id;
    await expect(
      db.insert(schema.especialAdmissions).values({ tenantId: reviewer.tenantId, gradeSheetId: especialId, studentId: passed, reason: "outro", grantedBy: reviewer.userId }),
    ).rejects.toThrow();
  });

  it("can't be opened from a pauta that isn't a published época normal", async () => {
    const db = await getDb();
    const [draft] = await db.select({ id: schema.gradeSheets.id }).from(schema.gradeSheets).where(eq(schema.gradeSheets.status, "rascunho")).limit(1);
    expect(await getResitOptions(reviewer, draft.id)).toBeNull();
    await expect(openResitSheet(reviewer, draft.id, "recurso")).rejects.toThrow(/publicada/);
  });
});
