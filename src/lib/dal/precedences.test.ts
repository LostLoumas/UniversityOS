import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { validateStudentRow } from "@/lib/registration";
import { getSheetDetail, publishSheet } from "./grade-workflow";
import { leftOut, precedenceAlerts, precedenceGaps, setPrecedences } from "./precedences";
import { getRegistrationContext, listStudents, registerStudents } from "./registration";
import {
  enrolInOwedDiscipline,
  getOwedDisciplines,
  leaveWithoutPrecedence,
  renewEnrolment,
  revokePrecedenceWaiver,
  StudentRecordError,
  waivePrecedence,
} from "./student-records";
import { generateOfferings, saveDiscipline } from "./structure";

/**
 * Precedências on the seeded demo university, whose plan has POO (EI107) and
 * Estruturas de Dados (EI201) requiring Programação (EI102, and EI201 also
 * POO), Bases de Dados II (EI208) requiring I (EI202) and Probabilidades
 * (EI209) requiring Estatística (EI106). The demo student, Edvânia
 * (EI2-M1), failed Estatística last year and is taking Bases de Dados I, whose
 * pauta is validated, not published.
 */

let admin: Viewer;
let secretaria: Viewer;
let docente: Viewer;
let edvania: string;
let edvaniaUser: string;
const disc = new Map<string, { id: string; name: string; yearOfStudy: number; semesterNumber: number; credits: number; workloadHours: number; courseId: string }>();

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

let seq = 700;
async function register(turma: string) {
  const ctx = await getRegistrationContext(secretaria);
  const r = validateStudentRow(
    {
      nome: `Teste Precedência ${seq}`,
      bi: `00${String(seq++).padStart(7, "0")}LA042`,
      data_nascimento: "15/03/2006",
      genero: "M",
      telefone: "923456789",
      provincia: "Luanda",
      municipio: "Viana",
      curso: "EI",
      ano: "1",
      turma,
      ano_ingresso: String(ctx.currentYear),
    },
    ctx,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  const [res] = await registerStudents(secretaria, [r.data], { generateFees: false });
  return res.studentId;
}

const id = (code: string) => disc.get(code)!.id;

/** A turma's offering of a disciplina, with its época normal pauta. */
async function offeringOf(classCode: string, code: string) {
  const db = await getDb();
  const [o] = await db
    .select({ id: schema.offerings.id, sheetId: schema.gradeSheets.id })
    .from(schema.offerings)
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, schema.offerings.classGroupId))
    .innerJoin(schema.academicYears, eq(schema.academicYears.id, schema.classGroups.academicYearId))
    .innerJoin(schema.gradeSheets, and(eq(schema.gradeSheets.offeringId, schema.offerings.id), eq(schema.gradeSheets.epoch, "normal")))
    .where(and(eq(schema.classGroups.code, classCode), eq(schema.academicYears.isCurrent, true), eq(schema.offerings.disciplineId, id(code))));
  return o;
}

beforeAll(async () => {
  admin = await viewerFor("admin@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  const db = await getDb();
  const [st] = await db
    .select({ id: schema.students.id, userId: schema.students.userId })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.users.email, "estudante@unipalanca.test"));
  edvania = st.id;
  edvaniaUser = st.userId;
  for (const d of await db.select().from(schema.disciplines).where(eq(schema.disciplines.tenantId, admin.tenantId))) disc.set(d.code, d);
});

describe("setting a disciplina's precedências", () => {
  it("takes only earlier disciplinas of the same plan, at most six, from whoever manages the structure", async () => {
    await expect(setPrecedences(secretaria, id("EI204"), [id("EI102")])).rejects.toThrow(/permissão/);
    await expect(setPrecedences(admin, id("EI102"), [id("EI107")])).rejects.toThrow(/semestre anterior/);
    await expect(setPrecedences(admin, id("EI201"), [id("EI202")])).rejects.toThrow(/semestre anterior/);
    await expect(setPrecedences(admin, id("EI209"), ["EI101", "EI102", "EI103", "EI104", "EI105", "EI106", "EI107"].map(id))).rejects.toThrow(/No máximo 6/);
    await expect(setPrecedences(admin, id("EI209"), ["not-a-uuid"])).rejects.toThrow(/plano/);
    expect(await setPrecedences(admin, id("EI209"), [id("EI106")])).toEqual({ changed: false });

    expect(await setPrecedences(admin, id("EI204"), [id("EI102"), id("EI101")])).toEqual({ changed: true });
    const db = await getDb();
    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "estrutura.precedencias"), eq(schema.auditLog.entityId, id("EI204"))));
    expect(entry.summary).toBe("Definiu as precedências de Matemática Discreta (EI204): Matemática (EI101) e Programação (EI102)");
  });

  it("keeps a disciplina from moving past what it requires, or before what requires it", async () => {
    const d = disc.get("EI107")!;
    const move = (yearOfStudy: number, semesterNumber: number) =>
      saveDiscipline(admin, { id: d.id, courseId: d.courseId, code: "EI107", name: d.name, yearOfStudy, semesterNumber, credits: d.credits, workloadHours: d.workloadHours });
    // POO requires Programação (1.º sem.): it can't go to the 1.º semester.
    await expect(move(1, 1)).rejects.toThrow(/Tem como precedência Programação/);
    // Estruturas de Dados (2.º ano, 1.º sem.) requires POO: it can't go there either.
    await expect(move(2, 1)).rejects.toThrow(/É precedência de Estruturas de Dados/);
    await expect(move(1, 2)).resolves.toMatchObject({ code: "EI107" });
  });
});

describe("whether a student meets them", () => {
  it("counts a disciplina passed, one still being taken and one taken earlier in the same matrícula", async () => {
    const db = await getDb();
    const gaps = (await precedenceGaps(db, admin.tenantId, [edvania], ["EI107", "EI201", "EI208", "EI209"].map(id))).get(edvania)!;
    // Passed Programação and POO; taking Bases de Dados I (pauta not published); failed Estatística.
    expect([...gaps.keys()]).toEqual([id("EI209")]);
    expect(gaps.get(id("EI209"))!.map((r) => r.code)).toEqual(["EI106"]);

    // A first-year student just registered takes Programação, not POO nor Estatística.
    const fresh = await register("EI1-M1");
    const out = await leftOut(db, admin.tenantId, fresh, ["EI201", "EI202", "EI206", "EI208", "EI209"].map(id));
    expect(Object.fromEntries([...out].map(([k, v]) => [disc.get([...disc].find(([, d]) => d.id === k)![0])!.name, v.map((r) => r.code)]))).toEqual({
      "Estruturas de Dados e Algoritmos": ["EI107"],
      Probabilidades: ["EI106"],
    });
  });

  it("leaves out, round after round, what depends on a disciplina left out", async () => {
    // Redes de Computadores (2.º sem.) now requires Estruturas de Dados (1.º sem.), which this student can't take.
    await setPrecedences(admin, id("EI206"), [id("EI201")]);
    const db = await getDb();
    const fresh = await register("EI1-M1");
    const out = await leftOut(db, admin.tenantId, fresh, ["EI201", "EI206"].map(id));
    expect([...out.keys()].sort()).toEqual([id("EI201"), id("EI206")].sort());
    expect(out.get(id("EI206"))!.map((r) => r.code)).toEqual(["EI201"]);
    // Edvânia passed POO: both are open to her.
    expect((await leftOut(db, admin.tenantId, edvania, ["EI201", "EI206"].map(id))).size).toBe(0);
    await setPrecedences(admin, id("EI206"), []);
  });
});

describe("a disciplina owed, taken with another turma", () => {
  it("can't be chosen until its precedence is done or being done", async () => {
    // A third-year student without results: Matemática Discreta (EI204, EI2-M1) needs Matemática and Programação.
    const student = await register("EI1-N1");
    const db = await getDb();
    await db.delete(schema.offeringEnrollments).where(eq(schema.offeringEnrollments.studentId, student));
    await db.update(schema.students).set({ currentYearOfStudy: 3, classGroupId: null }).where(eq(schema.students.id, student));

    const owed = (await getOwedDisciplines(secretaria, student))!;
    const ei204 = owed.choices.find((c) => c.code === "EI204")!;
    expect(ei204.missing!.map((m) => m.code)).toEqual(["EI101", "EI102"]);
    expect(owed.choices.find((c) => c.code === "EI205")!.missing).toBeNull();
    await expect(enrolInOwedDiscipline(secretaria, student, ei204.id)).rejects.toThrow(
      "Não pode ser inscrito em Matemática Discreta: faltam as precedências Matemática (EI101) e Programação (EI102).",
    );

    // Enrolled in both with a first-year turma, it may be taken the same year.
    for (const code of ["EI101", "EI102"]) {
      await enrolInOwedDiscipline(secretaria, student, owed.choices.find((c) => c.code === code && c.classCode === "EI1-M1")!.id);
    }
    const now = (await getOwedDisciplines(secretaria, student))!;
    expect(now.choices.find((c) => c.code === "EI204")!.missing).toBeNull();
    await expect(enrolInOwedDiscipline(secretaria, student, ei204.id)).resolves.toMatchObject({ discipline: "Matemática Discreta" });
  });
});

describe("opening a turma's disciplinas", () => {
  it("puts each student only in those whose precedências they meet, and says who was left out", async () => {
    const db = await getDb();
    const [group] = await db
      .select({ id: schema.classGroups.id, academicYearId: schema.classGroups.academicYearId })
      .from(schema.classGroups)
      .innerJoin(schema.academicYears, eq(schema.academicYears.id, schema.classGroups.academicYearId))
      .where(and(eq(schema.classGroups.code, "EI2-M1"), eq(schema.academicYears.isCurrent, true)));
    await db.insert(schema.semesters).values({
      tenantId: admin.tenantId,
      academicYearId: group.academicYearId,
      number: 2,
      label: "2.º Semestre",
      startsOn: "2027-03-01",
      endsOn: "2027-07-30",
    });
    // Who in the turma has passed Estatística.
    const turma = await db.select({ id: schema.students.id }).from(schema.students).where(eq(schema.students.classGroupId, group.id));
    const gaps = await precedenceGaps(db, admin.tenantId, turma.map((t) => t.id), [id("EI209")]);
    expect(gaps.has(edvania)).toBe(true);

    const r = await generateOfferings(admin, group.id);
    expect(r.opened).toBe(5);
    const prob = r.leftOut.find((l) => l.discipline === "Probabilidades")!;
    expect(prob.students).toHaveLength(gaps.size);
    expect(prob.students).toContain("Edvânia Manuel Sebastião");
    expect(r.leftOut.map((l) => l.discipline)).toEqual(["Probabilidades"]);

    const enrolled = async (code: string) =>
      (await db.select().from(schema.offeringEnrollments).where(eq(schema.offeringEnrollments.offeringId, (await offeringOf("EI2-M1", code)).id))).map((e) => e.studentId);
    expect(await enrolled("EI209")).not.toContain(edvania);
    expect((await enrolled("EI209")).length).toBe(turma.length - gaps.size);
    expect(await enrolled("EI208")).toContain(edvania); // taking Bases de Dados I
  });
});

describe("a student who fails a precedence while taking what requires it", () => {
  it("is flagged on publishing, on the record, the list and the pauta, and may be taken out", async () => {
    const db = await getDb();
    const bd1 = await offeringOf("EI2-M1", "EI202");
    // The validated pauta of Bases de Dados I has Edvânia failing it.
    await db
      .update(schema.grades)
      .set({ final: 7, result: "reprovado" })
      .where(and(eq(schema.grades.gradeSheetId, bd1.sheetId), eq(schema.grades.studentId, edvania)));
    expect(await precedenceAlerts(db, admin.tenantId, edvania)).toEqual([]);

    await publishSheet(secretaria, bd1.sheetId);
    const alerts = await precedenceAlerts(db, admin.tenantId, edvania);
    expect(alerts.map((a) => [a.code, a.classCode, a.missing.map((m) => m.code)])).toEqual([["EI208", "EI2-M1", ["EI202"]]]);

    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, secretaria.userId), eq(schema.notifications.title, "Sem precedência: Bases de Dados I")));
    expect(note.href).toBe("/academico/estudantes?filtro=sem_precedencia");
    expect(note.body).toMatch(/não (ficou aprovado|ficaram aprovados) em Bases de Dados I/);

    const flagged = await listStudents(secretaria, { filter: "sem_precedencia" });
    expect(flagged.rows.map((r) => r.studentId)).toContain(edvania);
    const owed = (await getOwedDisciplines(secretaria, edvania))!;
    expect(owed.withoutPrecedence.map((a) => [a.code, a.hasRecords])).toEqual([["EI208", false]]);

    // The Secretaria's pauta of Bases de Dados II says so; the docente's doesn't.
    const bd2 = await offeringOf("EI2-M1", "EI208");
    const detail = await getSheetDetail(secretaria, bd2.sheetId);
    expect(detail.withoutPrecedence.get(edvania)!.map((m) => m.code)).toEqual(["EI202"]);

    await expect(leaveWithoutPrecedence(docente, edvania, bd2.id)).rejects.toThrow(/secretaria/);
    await expect(leaveWithoutPrecedence(secretaria, edvania, (await offeringOf("EI2-M1", "EI206")).id)).rejects.toThrow(/cumpre as precedências/);
    expect(await leaveWithoutPrecedence(secretaria, edvania, bd2.id)).toBe("Bases de Dados II");
    expect(await db.select().from(schema.offeringEnrollments).where(and(eq(schema.offeringEnrollments.offeringId, bd2.id), eq(schema.offeringEnrollments.studentId, edvania)))).toEqual([]);
    const [told] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, edvaniaUser), eq(schema.notifications.title, "Saiu de Bases de Dados II")));
    expect(told.body).toContain("falta a precedência Bases de Dados I (EI202)");
    expect(await precedenceAlerts(db, admin.tenantId, edvania)).toEqual([]);
    expect((await listStudents(secretaria, { filter: "sem_precedencia" })).rows.map((r) => r.studentId)).not.toContain(edvania);
  });
});

describe("a dispensa de precedência", () => {
  it("lets the Secretaria put a student in a disciplina without its precedências, with a reason, until it ends", async () => {
    const db = await getDb();
    const prob = await offeringOf("EI2-M1", "EI209");
    // Left out of Probabilidades (Estatística failed) and taken out of Bases de Dados II above.
    const before = (await getOwedDisciplines(secretaria, edvania))!;
    expect(before.leftOutOfTurma.map((o) => [o.code, o.missing?.map((m) => m.code)])).toEqual([
      ["EI208", ["EI202"]],
      ["EI209", ["EI106"]],
    ]);
    expect(before.waivable.map((w) => w.code).sort()).toEqual(["EI208", "EI209"]);
    await expect(enrolInOwedDiscipline(secretaria, edvania, prob.id)).rejects.toThrow(/falta a precedência Estatística/);

    await expect(waivePrecedence(docente, edvania, id("EI209"), "Equivalência da universidade de origem")).rejects.toThrow(/secretaria/);
    await expect(waivePrecedence(secretaria, edvania, id("EI209"), "ok")).rejects.toThrow(StudentRecordError);
    await expect(waivePrecedence(secretaria, edvania, id("EI207"), "Decisão da direcção")).rejects.toThrow(/cumpre as precedências/);
    expect(await waivePrecedence(secretaria, edvania, id("EI209"), "Decisão da direcção, despacho n.º 8/2026")).toBe("Probabilidades");
    await expect(waivePrecedence(secretaria, edvania, id("EI209"), "Outra vez a mesma")).rejects.toThrow(/já tem dispensa/);

    const after = (await getOwedDisciplines(secretaria, edvania))!;
    expect(after.waivers.map((w) => [w.code, w.reason, w.grantedBy])).toEqual([["EI209", "Decisão da direcção, despacho n.º 8/2026", "Teresa Neto"]]);
    expect(after.leftOutOfTurma.find((o) => o.code === "EI209")!.missing).toBeNull();
    expect(after.waivable.map((w) => w.code)).toEqual(["EI208"]);
    await expect(enrolInOwedDiscipline(secretaria, edvania, prob.id)).resolves.toMatchObject({ discipline: "Probabilidades" });
    expect(await precedenceAlerts(db, admin.tenantId, edvania)).toEqual([]);
    const [told] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, edvaniaUser), eq(schema.notifications.title, "Dispensa de precedência: Probabilidades")));
    expect(told.body).toBe("A secretaria dispensou-o(a) de ter feito Estatística (EI106) para frequentar Probabilidades. Motivo: Decisão da direcção, despacho n.º 8/2026");

    // Ended, the precedence counts again: she stays in Probabilidades, flagged.
    await expect(revokePrecedenceWaiver(secretaria, edvania, after.waivers[0].id)).resolves.toBe("Probabilidades");
    await expect(revokePrecedenceWaiver(secretaria, edvania, after.waivers[0].id)).rejects.toThrow(/já terminada/);
    expect((await precedenceAlerts(db, admin.tenantId, edvania)).map((a) => a.code)).toEqual(["EI209"]);
    expect((await listStudents(secretaria, { filter: "sem_precedencia" })).rows.map((r) => r.studentId)).toContain(edvania);
    const log = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, edvania), inArray(schema.auditLog.action, ["estudante.precedencia_dispensada", "estudante.dispensa_terminada"])));
    expect(log.map((l) => l.action).sort()).toEqual(["estudante.dispensa_terminada", "estudante.precedencia_dispensada"]);

    // A dispensa makes a renewal take the disciplina too.
    expect((await leftOut(db, admin.tenantId, edvania, [id("EI208")])).size).toBe(1);
    await waivePrecedence(secretaria, edvania, id("EI208"), "Equivalência a Bases de Dados I");
    expect((await leftOut(db, admin.tenantId, edvania, [id("EI208")])).size).toBe(0);
  });
});

describe("renewing the matrícula", () => {
  it("enrols in the new turma's disciplinas the student may take, and says which were left out", async () => {
    const student = await register("EI1-M1");
    const db = await getDb();
    const [st] = await db.select().from(schema.students).where(eq(schema.students.id, student));
    await db.update(schema.academicYears).set({ isCurrent: false }).where(eq(schema.academicYears.tenantId, admin.tenantId));
    const [ay] = await db
      .insert(schema.academicYears)
      .values({ tenantId: admin.tenantId, label: "2027/2028", startsOn: "2027-10-04", endsOn: "2028-07-28", isCurrent: true })
      .returning();
    await db.insert(schema.semesters).values([
      { tenantId: admin.tenantId, academicYearId: ay.id, number: 1, label: "1.º Semestre", startsOn: "2027-10-04", endsOn: "2028-02-25" },
      { tenantId: admin.tenantId, academicYearId: ay.id, number: 2, label: "2.º Semestre", startsOn: "2028-03-06", endsOn: "2028-07-28" },
    ]);
    const [group] = await db
      .insert(schema.classGroups)
      .values({ tenantId: admin.tenantId, courseId: st.courseId, academicYearId: ay.id, yearOfStudy: 2, code: "EI2-P27", regime: "regular", shift: "manha" })
      .returning();
    expect((await generateOfferings(admin, group.id)).opened).toBe(10);

    // Still taking Programação and the rest of the 1.º semestre (not published); never took POO nor Estatística.
    const r = await renewEnrolment(secretaria, student, { yearOfStudy: 2, classGroupId: group.id, generateFees: false });
    expect(r.leftOut).toBe(
      "Estruturas de Dados e Algoritmos (falta a precedência Programação Orientada a Objectos (EI107)); Probabilidades (falta a precedência Estatística (EI106))",
    );
    expect(r.disciplines).toBe(8);
    const offerings = await db.select({ id: schema.offerings.id, disciplineId: schema.offerings.disciplineId }).from(schema.offerings).where(eq(schema.offerings.classGroupId, group.id));
    const mine = await db
      .select({ offeringId: schema.offeringEnrollments.offeringId })
      .from(schema.offeringEnrollments)
      .where(and(eq(schema.offeringEnrollments.studentId, student), inArray(schema.offeringEnrollments.offeringId, offerings.map((o) => o.id))));
    const codes = mine.map((m) => [...disc].find(([, d]) => d.id === offerings.find((o) => o.id === m.offeringId)!.disciplineId)![0]).sort();
    expect(codes).toEqual(["EI202", "EI203", "EI204", "EI205", "EI206", "EI207", "EI208", "EI210"]);
    const [told] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, st.userId), eq(schema.notifications.title, "Matrícula renovada para 2027/2028")));
    expect(told?.body ?? "").toContain("Não ficou inscrito(a) em Estruturas de Dados e Algoritmos");
  });
});
