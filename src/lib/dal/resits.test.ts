import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  getResitOptions,
  getSheetDetail,
  openResitSheet,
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
    await expect(openResitSheet(reviewer, normalId, "especial", [passed])).rejects.toBeInstanceOf(WorkflowError);
    const id = await openResitSheet(reviewer, normalId, "especial", [missed]);
    const detail = await getSheetDetail(reviewer, id);
    expect(detail.roster.map((r) => r.studentId)).toEqual([missed]);

    const after = await getResitOptions(reviewer, normalId);
    expect(after?.especial.sheet?.id).toBe(id);
    expect(after?.especial.admitted.map((a) => a.studentId)).toEqual([missed]);
  });

  it("can't be opened from a pauta that isn't a published época normal", async () => {
    const db = await getDb();
    const [draft] = await db.select({ id: schema.gradeSheets.id }).from(schema.gradeSheets).where(eq(schema.gradeSheets.status, "rascunho")).limit(1);
    expect(await getResitOptions(reviewer, draft.id)).toBeNull();
    await expect(openResitSheet(reviewer, draft.id, "recurso")).rejects.toThrow(/publicada/);
  });
});
