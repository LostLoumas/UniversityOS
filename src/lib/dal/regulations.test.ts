import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { DEFAULT_RULES } from "@/lib/grading";
import { getSheetDetail } from "./grade-workflow";
import { assignRegulation, createRegulation, deleteRegulation, getRegulation, listRegulations, RegulationError, saveRegulation } from "./regulations";

/** Regulations per course and per disciplina, against the seeded demo university. */

let secretaria: Viewer;
let docente: Viewer;
let courseId: string;
let disciplineId: string;
let draftSheetId: string; // EI204, not yet validated: follows the regulation in force
let publishedSheetId: string; // EI201, published: keeps its frozen rules

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

async function sheetOf(code: string) {
  const db = await getDb();
  const [row] = await db
    .select({ id: schema.gradeSheets.id, disciplineId: schema.disciplines.id, courseId: schema.disciplines.courseId })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, code), eq(schema.gradeSheets.epoch, "normal")));
  return row;
}

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  const draft = await sheetOf("EI204");
  draftSheetId = draft.id;
  disciplineId = draft.disciplineId;
  courseId = draft.courseId;
  publishedSheetId = (await sheetOf("EI201")).id;
});

describe("regulations per course and disciplina", () => {
  it("lists the general regulation first, covering every course", async () => {
    const list = await listRegulations(secretaria);
    expect(list[0].isDefault).toBe(true);
    expect(list[0].coursesByDefault).toBeGreaterThan(0);
    await expect(listRegulations(docente)).rejects.toBeInstanceOf(RegulationError);
  });

  it("creates one from the general rules, applies it to a course, then a disciplina's own wins", async () => {
    const id = await createRegulation(secretaria, "Engenharia — exigente");
    await expect(createRegulation(secretaria, "Engenharia — exigente")).rejects.toThrow(/Já há/);
    const created = await getRegulation(secretaria, id);
    expect(created.rules).toMatchObject({ passMark: DEFAULT_RULES.passMark, continuousWeight: DEFAULT_RULES.continuousWeight });

    expect(await saveRegulation(secretaria, id, "Engenharia — exigente", { ...created.rules, passMark: 12, continuousWeight: 40, examWeight: 60 })).toEqual([]);
    expect(await saveRegulation(secretaria, id, "Engenharia — exigente", { ...created.rules, continuousWeight: 40, examWeight: 50 })).toHaveLength(1);

    await assignRegulation(secretaria, id, [courseId], []);
    const draft = await getSheetDetail(secretaria, draftSheetId);
    expect(draft.scheme).toMatchObject({ id, name: "Engenharia — exigente", frozen: false });
    expect(draft.scheme.rules.passMark).toBe(12);
    // A published pauta keeps the rules it was validated with.
    const published = await getSheetDetail(secretaria, publishedSheetId);
    expect(published.scheme.frozen).toBe(true);
    expect(published.scheme.rules.passMark).toBe(DEFAULT_RULES.passMark);

    const practical = await createRegulation(secretaria, "Disciplinas práticas");
    const p = await getRegulation(secretaria, practical);
    await saveRegulation(secretaria, practical, p.name, { ...p.rules, continuousWeight: 70, examWeight: 30 });
    await assignRegulation(secretaria, practical, [], [disciplineId]);
    expect((await getSheetDetail(secretaria, draftSheetId)).scheme).toMatchObject({ id: practical, rules: { continuousWeight: 70 } });

    const list = await listRegulations(secretaria);
    expect(list.find((r) => r.id === id)?.courses.map((c) => c.id)).toEqual([courseId]);
    expect(list.find((r) => r.id === practical)?.disciplines.map((d) => d.id)).toEqual([disciplineId]);

    // Taking the disciplina out sends it back to its course's regulation.
    await assignRegulation(secretaria, practical, [], []);
    expect((await getSheetDetail(secretaria, draftSheetId)).scheme.id).toBe(id);

    const db = await getDb();
    const log = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "regulamento.aplicado"), eq(schema.auditLog.entityId, id)));
    expect(log[0].summary).toMatch(/1 curso e 0 disciplinas/);

    // Deletion: refused while in use or once a pauta used it; the general one never.
    await expect(deleteRegulation(secretaria, id)).rejects.toThrow(/Retire primeiro/);
    await deleteRegulation(secretaria, practical);
    await expect(getRegulation(secretaria, practical)).rejects.toThrow(/não encontrado/);
    await expect(deleteRegulation(secretaria, list[0].id)).rejects.toThrow(/geral/);
    await expect(assignRegulation(secretaria, list[0].id, [courseId], [])).rejects.toThrow(/geral/);

    await assignRegulation(secretaria, id, [], []);
    expect((await getSheetDetail(secretaria, draftSheetId)).scheme.id).toBe(list[0].id);
  });

  it("refuses courses of another university", async () => {
    const id = await createRegulation(secretaria, "Outro");
    const foreign: Viewer = { ...secretaria, tenantId: "00000000-0000-0000-0000-000000000000" };
    await expect(getRegulation(foreign, id)).rejects.toThrow(/não encontrado/);
    await expect(assignRegulation(secretaria, id, ["00000000-0000-0000-0000-000000000000"], [])).rejects.toThrow(/não existe/);
  });
});
