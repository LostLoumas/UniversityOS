import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  publishSheet,
  returnSheet,
  saveGrades,
  submitSheet,
  validateSheet,
  WorkflowError,
} from "./grade-workflow";
import { getCurrentSemesterOverview, getPublishedGrades, getPublishedPauta } from "./student";

/**
 * Runs the whole grade publication workflow against the seeded demo
 * university in an in-memory PostgreSQL (PGlite).
 */

let lecturer: Viewer;
let otherLecturer: Viewer;
let reviewer: Viewer;
let student: Viewer;
let sheetId: string; // Matemática Discreta — "rascunho", partially graded in the seed

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  // React's cache() keys by argument identity; a fresh object per test is fine.
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

beforeAll(async () => {
  const db = await getDb();
  lecturer = await viewerFor("docente@unipalanca.test");
  otherLecturer = await viewerFor("isabel.cassoma@unipalanca.test");
  reviewer = await viewerFor("academico@unipalanca.test");
  student = await viewerFor("estudante@unipalanca.test");
  const [row] = await db
    .select({ id: schema.gradeSheets.id })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(eq(schema.disciplines.code, "EI204"));
  sheetId = row.id;
});

async function roster() {
  const db = await getDb();
  const rows = await db
    .select({ studentId: schema.offeringEnrollments.studentId, grade: schema.grades })
    .from(schema.gradeSheets)
    .innerJoin(schema.offeringEnrollments, eq(schema.offeringEnrollments.offeringId, schema.gradeSheets.offeringId))
    .leftJoin(
      schema.grades,
      and(eq(schema.grades.gradeSheetId, schema.gradeSheets.id), eq(schema.grades.studentId, schema.offeringEnrollments.studentId)),
    )
    .where(eq(schema.gradeSheets.id, sheetId));
  return rows;
}

describe("grade publication workflow", () => {
  it("never shows grades of unpublished pautas to students", async () => {
    const overview = await getCurrentSemesterOverview(student);
    const byCode = Object.fromEntries(overview.map((o) => [o.code, o.grade]));
    expect(byCode.EI201).not.toBeNull(); // publicada
    expect(byCode.EI202).toBeNull(); // validada
    expect(byCode.EI203).toBeNull(); // submetida
    expect(byCode.EI204).toBeNull(); // rascunho
    expect(await getPublishedPauta(student, sheetId)).toBeNull();
  });

  it("only lets the assigned lecturer enter grades", async () => {
    const [first] = await roster();
    await expect(
      saveGrades(otherLecturer, sheetId, [{ studentId: first.studentId, continuous: 12, exam: 12, examAbsent: false }], ""),
    ).rejects.toBeInstanceOf(WorkflowError);
  });

  it("rejects grades outside the scale", async () => {
    const [first] = await roster();
    await expect(
      saveGrades(lecturer, sheetId, [{ studentId: first.studentId, continuous: 21, exam: 12, examAbsent: false }], ""),
    ).rejects.toThrow(/entre 0 e 20/);
  });

  it("blocks submission while grades are missing", async () => {
    await expect(submitSheet(lecturer, sheetId)).rejects.toThrow(/todos os estudantes/);
  });

  it("requires a reason to change an existing grade, and records it", async () => {
    const rows = await roster();
    const graded = rows.find((r) => r.grade?.continuous !== null && r.grade !== null)!;
    const entry = { studentId: graded.studentId, continuous: 17, exam: 15, examAbsent: false };
    await expect(saveGrades(lecturer, sheetId, [entry], "  ")).rejects.toThrow(/motivo/);
    await saveGrades(lecturer, sheetId, [entry], "Correcção após revisão de prova");

    const db = await getDb();
    const log = await db
      .select()
      .from(schema.gradeAuditLog)
      .where(and(eq(schema.gradeAuditLog.gradeSheetId, sheetId), eq(schema.gradeAuditLog.action, "alteracao")));
    expect(log.find((l) => l.field === "continuous")).toMatchObject({
      newValue: "17",
      reason: "Correcção após revisão de prova",
      actorUserId: lecturer.userId,
    });
  });

  it("runs submit → return → resubmit → validate → publish, then students see the grades", async () => {
    const rows = await roster();
    await saveGrades(
      lecturer,
      sheetId,
      rows
        .filter((r) => r.grade?.exam == null)
        .map((r) => ({ studentId: r.studentId, continuous: r.grade?.continuous ?? 11, exam: 12, examAbsent: false })),
      "",
    );

    // Two lecturers granted validation: one for the whole university, one limited to another faculty.
    const db0 = await getDb();
    const [otherFaculty] = await db0
      .insert(schema.faculties)
      .values({ tenantId: lecturer.tenantId, code: "FXT", name: "Faculdade de Teste" })
      .returning();
    await db0.update(schema.users).set({ grants: ["pautas.validar"] }).where(eq(schema.users.email, "joaquim.lutonda@unipalanca.test"));
    await db0
      .update(schema.users)
      .set({ grants: ["pautas.validar"], scopeFacultyId: otherFaculty.id })
      .where(eq(schema.users.email, "isabel.cassoma@unipalanca.test"));

    await submitSheet(lecturer, sheetId);
    const told = async (email: string) => {
      const [u] = await db0.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
      const n = await db0
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.title, "Pauta para validação")));
      return n.length > 0;
    };
    expect(await told("academico@unipalanca.test")).toBe(true);
    expect(await told("joaquim.lutonda@unipalanca.test")).toBe(true);
    expect(await told("isabel.cassoma@unipalanca.test")).toBe(false); // outside her âmbito

    await expect(publishSheet(reviewer, sheetId)).rejects.toThrow(/validadas/); // can't skip validation
    await expect(validateSheet(lecturer, sheetId)).rejects.toThrow(/permissão/); // lecturer can't validate

    await expect(returnSheet(reviewer, sheetId, "")).rejects.toThrow(/motivo/);
    await returnSheet(reviewer, sheetId, "Rever nota do exame");
    await submitSheet(lecturer, sheetId);
    await validateSheet(reviewer, sheetId);
    expect((await getPublishedGrades(student)).some((g) => g.disciplineCode === "EI204")).toBe(false);

    await publishSheet(reviewer, sheetId);
    const mine = (await getPublishedGrades({ ...student })).find((g) => g.disciplineCode === "EI204");
    expect(mine?.final).not.toBeNull();

    const db = await getDb();
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, student.userId));
    expect(notes.some((n) => n.title.includes("Matemática Discreta"))).toBe(true);

    const transitions = await db
      .select({ action: schema.gradeAuditLog.action })
      .from(schema.gradeAuditLog)
      .where(eq(schema.gradeAuditLog.gradeSheetId, sheetId));
    const actions = transitions.map((t) => t.action);
    for (const a of ["submissao", "devolucao", "validacao", "publicacao"] as const) expect(actions).toContain(a);
  });

  it("isolates tenants", async () => {
    const foreign: Viewer = { ...reviewer, tenantId: "00000000-0000-0000-0000-000000000000" };
    await expect(validateSheet(foreign, sheetId)).rejects.toThrow(/não encontrada/);
  });
});
