import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { getRenewalBatch, getRenewalSuggestion, listRenewalGroups, renewMany } from "./renewal";

/**
 * Renewing a whole turma at the start of a new academic year, against the
 * seeded demo university: 2026/2027 is current in the seed; here 2027/2028
 * begins. Edvânia (the demo student, 2.º ano, turma EI2-M1) failed Estatística
 * (1.º ano) and has 2.º ano pautas not yet published.
 */

let secretaria: Viewer;
let docente: Viewer;
let edvania: string;
let oldTurma: string; // EI2-M1, 2026/2027
let third: string; // EI3-M1, 2027/2028
let second: string; // EI2-M1, 2027/2028
let ayId: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

/** The progression settings to try (undefined: back to the defaults, 2 disciplinas). */
async function setRule(rule: { maxOwedToProgress?: number; maxOwedCreditsToProgress?: number; progressionBy?: string } | undefined) {
  const db = await getDb();
  await db
    .update(schema.institutions)
    .set({
      settings:
        rule === undefined
          ? sql`settings - 'maxOwedToProgress' - 'maxOwedCreditsToProgress' - 'progressionBy'`
          : sql`settings || ${JSON.stringify(rule)}::jsonb`,
    })
    .where(eq(schema.institutions.id, secretaria.tenantId));
}

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  const db = await getDb();
  const [st] = await db
    .select({ id: schema.students.id, classGroupId: schema.students.classGroupId, courseId: schema.students.courseId })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.users.email, "estudante@unipalanca.test"));
  edvania = st.id;
  oldTurma = st.classGroupId!;

  await db.update(schema.academicYears).set({ isCurrent: false }).where(eq(schema.academicYears.tenantId, secretaria.tenantId));
  const [ay] = await db
    .insert(schema.academicYears)
    .values({ tenantId: secretaria.tenantId, label: "2027/2028", startsOn: "2027-10-04", endsOn: "2028-07-28", isCurrent: true })
    .returning();
  ayId = ay.id;
  const groups = await db
    .insert(schema.classGroups)
    .values([
      { tenantId: secretaria.tenantId, courseId: st.courseId, academicYearId: ay.id, yearOfStudy: 2, code: "EI2-M1", shift: "manha" },
      { tenantId: secretaria.tenantId, courseId: st.courseId, academicYearId: ay.id, yearOfStudy: 3, code: "EI3-N1", shift: "noite", regime: "pos_laboral" },
      { tenantId: secretaria.tenantId, courseId: st.courseId, academicYearId: ay.id, yearOfStudy: 3, code: "EI3-M1", shift: "manha" },
    ])
    .returning();
  second = groups[0].id;
  third = groups[2].id;
});

describe("renewing a turma's matrículas", () => {
  it("lists last year's turmas with the students still to renew", async () => {
    const { academicYear, groups } = await listRenewalGroups(secretaria);
    expect(academicYear).toBe("2027/2028");
    const ei2 = groups.find((g) => g.classGroupId === oldTurma);
    const db = await getDb();
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.students)
      .where(and(eq(schema.students.classGroupId, oldTurma), sql`${schema.students.status} in ('matriculado','inscrito')`));
    expect(ei2).toMatchObject({ code: "EI2-M1", groupYear: "2026/2027", yearOfStudy: 2, students: n });
    await expect(listRenewalGroups(docente)).rejects.toThrow(/secretaria/);
  });

  it("suggests each student's year from the disciplinas still owed, and a turma of that year", async () => {
    const batch = (await getRenewalBatch(secretaria, { classGroupId: oldTurma }))!;
    expect(batch.label).toBe("Turma EI2-M1 (2026/2027)");
    expect(batch.classGroups.map((g) => g.code)).toEqual(["EI2-M1", "EI3-M1", "EI3-N1"]);
    const me = batch.students.find((x) => x.studentId === edvania)!;
    // 1.º ano: Estatística failed. 2.º ano: only EI201 published, 9 to come.
    expect(me.standing).toEqual({ owed: 1, unpublished: 9, owedCredits: 5, unpublishedCredits: 50 });
    expect(me.suggestion).toMatchObject({ kind: "rever", year: 3 });
    expect(me.suggestedTurmaId).toBe(third); // same regime and shift as EI2-M1
    // Her own page suggests the same.
    expect(await getRenewalSuggestion(secretaria, edvania)).toMatchObject({ suggestion: { kind: "rever", year: 3 }, suggestedTurmaId: third });

    // With every result in, she moves up with one disciplina owed…
    const db = await getDb();
    const pending = await db
      .select({ id: schema.gradeSheets.id })
      .from(schema.gradeSheets)
      .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
      .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
      .where(and(sql`${schema.disciplines.code} in ('EI202','EI203','EI204','EI205')`, eq(schema.gradeSheets.epoch, "normal")));
    expect(pending).toHaveLength(4);
    await db.execute(sql`update grade_sheets set status = 'publicada' where id in (${sql.join(pending.map((p) => sql`${p.id}`), sql`, `)})`);
    await db
      .insert(schema.grades)
      .values(pending.map((p) => ({ tenantId: secretaria.tenantId, gradeSheetId: p.id, studentId: edvania, result: "pendente" as const })))
      .onConflictDoNothing();
    await db
      .update(schema.grades)
      .set({ result: "aprovado", final: 12 })
      .where(and(eq(schema.grades.studentId, edvania), sql`grade_sheet_id in (${sql.join(pending.map((p) => sql`${p.id}`), sql`, `)})`));
    // …with the 2.º semestre (5 disciplinas never opened) still missing, she is still "a confirmar".
    let again = (await getRenewalBatch(secretaria, { classGroupId: oldTurma }))!.students.find((x) => x.studentId === edvania)!;
    expect(again.standing).toEqual({ owed: 1, unpublished: 5, owedCredits: 5, unpublishedCredits: 28 });

    const mine = async () => (await getRenewalBatch(secretaria, { classGroupId: oldTurma }))!.students.find((x) => x.studentId === edvania)!;
    try {
      // If the university allows 0 em atraso she repeats, in a 2.º ano turma.
      await setRule({ maxOwedToProgress: 0 });
      again = await mine();
      expect(again.suggestion).toMatchObject({ kind: "repete", year: 2 });
      expect(again.suggestedTurmaId).toBe(second);

      // Counting credits instead, Estatística's 5 are over a limit of 4 (the disciplinas' limit no longer counts)…
      await setRule({ progressionBy: "creditos", maxOwedCreditsToProgress: 4 });
      expect((await mine()).suggestion).toEqual({ kind: "repete", year: 2, reason: "1 disciplina em atraso (5 créditos); transita com 4 créditos no máximo." });
      // …and within 40 even failing all 28 still to come: she moves up.
      await setRule({ progressionBy: "creditos", maxOwedCreditsToProgress: 40 });
      expect((await mine()).suggestion).toEqual({ kind: "transita", year: 3, reason: "Transita com 1 disciplina em atraso (5 créditos)." });
      expect((await getRenewalSuggestion(secretaria, edvania))!.suggestion.kind).toBe("transita");
      // Both limits: 40 credits, but at most 0 disciplinas.
      await setRule({ progressionBy: "ambos", maxOwedCreditsToProgress: 40, maxOwedToProgress: 0 });
      expect((await mine()).suggestion).toEqual({ kind: "repete", year: 2, reason: "1 disciplina em atraso (5 créditos); transita com 0 disciplinas e 40 créditos no máximo." });
      // 2 disciplinas at most: failing the five to come would be too many, so it's for the Secretaria to decide.
      await setRule({ progressionBy: "ambos", maxOwedCreditsToProgress: 40, maxOwedToProgress: 2 });
      expect((await mine()).suggestion).toMatchObject({ kind: "rever", year: 3 });
    } finally {
      await setRule(undefined);
    }
  });

  it("refuses to issue charges without the year's fee plan, before renewing anyone", async () => {
    await expect(renewMany(secretaria, [{ studentId: edvania, yearOfStudy: 3, classGroupId: third }], { generateFees: true })).rejects.toThrow(
      /plano de propinas para 2027\/2028/,
    );
    const db = await getDb();
    const years = await db.select().from(schema.enrollments).where(and(eq(schema.enrollments.studentId, edvania), eq(schema.enrollments.academicYearId, ayId)));
    expect(years).toHaveLength(0);
  });

  it("renews each student on their own, reports those refused, and leaves the rest of the turma waiting", async () => {
    const db = await getDb();
    const [{ courseId }] = await db.select({ courseId: schema.students.courseId }).from(schema.students).where(eq(schema.students.id, edvania));
    await db.insert(schema.feePlans).values({
      tenantId: secretaria.tenantId,
      courseId,
      academicYearId: ayId,
      enrollmentFeeCents: 2_500_000,
      monthlyFeeCents: 4_850_000,
      firstMonth: "2027-10",
      instalments: 10,
      dueDay: 10,
    });
    const batch = (await getRenewalBatch(secretaria, { classGroupId: oldTurma }))!;
    expect(batch.hasFeePlan).toBe(true);
    const [a, b] = batch.students.filter((x) => x.studentId !== edvania);

    const r = await renewMany(
      secretaria,
      [
        { studentId: edvania, yearOfStudy: 3, classGroupId: third },
        { studentId: a.studentId, yearOfStudy: 2, classGroupId: second },
        { studentId: b.studentId, yearOfStudy: 3, classGroupId: second }, // a 2.º ano turma
      ],
      { generateFees: true },
    );
    expect(r.renewed.map((x) => x.studentId)).toEqual([edvania, a.studentId]);
    expect(r.refused).toEqual([{ studentId: b.studentId, name: b.name, reason: "A turma EI2-M1 é do 2.º ano." }]);
    expect(r.invoices).toBe(22);

    const [me] = await db.select().from(schema.students).where(eq(schema.students.id, edvania));
    expect(me).toMatchObject({ currentYearOfStudy: 3, classGroupId: third });
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "estudante.matriculas_renovadas"));
    expect(log.summary).toBe("Renovou 2 matrículas para 2027/2028 (1 recusadas)");

    // Renewed students leave the list; asking again is refused, not done twice.
    const left = (await getRenewalBatch(secretaria, { classGroupId: oldTurma }))!;
    expect(left.students.map((x) => x.studentId)).not.toContain(a.studentId);
    expect(left.students.map((x) => x.studentId)).toContain(b.studentId);
    const twice = await renewMany(secretaria, [{ studentId: a.studentId, yearOfStudy: 2, classGroupId: second }], { generateFees: false });
    expect(twice.refused[0].reason).toMatch(/já está feita/);
  });

  it("is for the Secretaria, inside its âmbito", async () => {
    await expect(renewMany(docente, [{ studentId: edvania, yearOfStudy: 3, classGroupId: null }], { generateFees: false })).rejects.toThrow(/secretaria/);
    await expect(renewMany(secretaria, [], { generateFees: false })).rejects.toThrow(/Escolha/);
    const db = await getDb();
    const [faculty] = await db.insert(schema.faculties).values({ tenantId: secretaria.tenantId, code: "FOUT", name: "Outra Faculdade" }).returning();
    const scoped: Viewer = { ...secretaria, scopeFacultyId: faculty.id };
    expect((await listRenewalGroups(scoped)).groups).toEqual([]);
    expect((await getRenewalBatch(scoped, { classGroupId: oldTurma }))?.students).toEqual([]);
  });
});
