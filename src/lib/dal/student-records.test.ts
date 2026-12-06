import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { validateStudentRow } from "@/lib/registration";
import { getMyOfferingAttendance, getOfferingAttendance } from "./attendance";
import { getRegistrationContext, listStudents, registerStudents, STUDENTS_PER_PAGE } from "./registration";
import {
  changeClassGroup,
  changeStudentStatus,
  getStudentEditContext,
  renewEnrolment,
  StudentRecordError,
  updatePersonalData,
} from "./student-records";

/** The Secretaria's changes to a student after registration, against the seeded demo university. */

let secretaria: Viewer;
let docente: Viewer;
let demoStudentId: string;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

let seq = 500;
async function register(turma: string, ano = "1") {
  const ctx = await getRegistrationContext(secretaria);
  const r = validateStudentRow(
    {
      nome: `Teste Registo ${seq}`,
      bi: `00${String(seq++).padStart(7, "0")}LA042`,
      data_nascimento: "15/03/2006",
      genero: "F",
      telefone: "923456789",
      provincia: "Luanda",
      municipio: "Viana",
      curso: "EI",
      ano,
      turma,
      ano_ingresso: String(ctx.currentYear),
    },
    ctx,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  const [res] = await registerStudents(secretaria, [r.data], { generateFees: false });
  return res.studentId;
}

const personal = {
  nome: "Edvânia Sebastião",
  bi: "",
  data_nascimento: "",
  genero: "F",
  telefone: "",
  provincia: "Luanda",
  municipio: "",
};

async function currentPersonal(studentId: string) {
  const db = await getDb();
  const [{ u }] = await db
    .select({ u: schema.users })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.students.id, studentId));
  return {
    ...personal,
    nome: u.fullName,
    bi: u.biNumber!,
    data_nascimento: `${u.birthDate!.slice(8, 10)}/${u.birthDate!.slice(5, 7)}/${u.birthDate!.slice(0, 4)}`,
    genero: u.gender!,
    telefone: u.phone!,
    email_pessoal: u.personalEmail ?? "",
    provincia: u.province!,
    municipio: u.municipality!,
    bairro: u.neighbourhood ?? "",
    morada: u.street ?? "",
    userId: u.id,
  };
}

/** A turma's offerings this year by disciplina code, with their época normal pauta. */
async function offeringsOf(code: string) {
  const db = await getDb();
  const rows = await db
    .select({ id: schema.offerings.id, code: schema.disciplines.code, discipline: schema.disciplines.name, sheetId: schema.gradeSheets.id })
    .from(schema.offerings)
    .innerJoin(schema.classGroups, eq(schema.classGroups.id, schema.offerings.classGroupId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .innerJoin(schema.semesters, eq(schema.semesters.id, schema.offerings.semesterId))
    .innerJoin(schema.gradeSheets, and(eq(schema.gradeSheets.offeringId, schema.offerings.id), eq(schema.gradeSheets.epoch, "normal")))
    .where(and(eq(schema.classGroups.code, code), eq(schema.semesters.isCurrent, true)));
  return new Map(rows.map((r) => [r.code, r]));
}

beforeAll(async () => {
  secretaria = await viewerFor("academico@unipalanca.test");
  docente = await viewerFor("docente@unipalanca.test");
  const db = await getDb();
  const [st] = await db
    .select({ id: schema.students.id })
    .from(schema.students)
    .innerJoin(schema.users, eq(schema.users.id, schema.students.userId))
    .where(eq(schema.users.email, "estudante@unipalanca.test"));
  demoStudentId = st.id;
});

describe("correcting a student's personal data", () => {
  it("saves the changes field by field, logs them and tells the student", async () => {
    const before = await currentPersonal(demoStudentId);
    const { userId, ...raw } = before;
    const changed = await updatePersonalData(secretaria, demoStudentId, { ...raw, telefone: "912 000 111", municipio: "Belas" });
    expect(changed).toEqual(["Telefone", "Município"]);

    const db = await getDb();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(u.phone).toBe("+244912000111");
    expect(u.municipality).toBe("Belas");
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "estudante.dados_alterados"), eq(schema.auditLog.entityId, demoStudentId)));
    expect(log.summary).toMatch(/telefone de "\+244\d+" para "\+244912000111"/);
    expect((log.metadata as { changes: unknown[] }).changes).toHaveLength(2);
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId));
    expect(notes.some((n) => n.title === "Os seus dados foram corrigidos")).toBe(true);

    expect(await updatePersonalData(secretaria, demoStudentId, { ...raw, telefone: "912 000 111", municipio: "Belas" })).toEqual([]);
  });

  it("refuses invalid data and another person's BI", async () => {
    const { userId, ...raw } = await currentPersonal(demoStudentId);
    void userId;
    const bad = await updatePersonalData(secretaria, demoStudentId, { ...raw, bi: "123", data_nascimento: "31/02/2006" }).catch((e) => e);
    expect(bad).toBeInstanceOf(StudentRecordError);
    expect(Object.keys(bad.fieldErrors)).toEqual(expect.arrayContaining(["bi", "data_nascimento"]));

    const db = await getDb();
    const [other] = await db
      .select({ bi: schema.users.biNumber })
      .from(schema.users)
      .where(and(eq(schema.users.role, "student"), ne(schema.users.email, "estudante@unipalanca.test")))
      .limit(1);
    const taken = await updatePersonalData(secretaria, demoStudentId, { ...raw, bi: other.bi! }).catch((e) => e);
    expect(taken.fieldErrors).toEqual({ bi: "Já há outra pessoa registada com este BI." });
  });

  it("is for the Secretaria only", async () => {
    const { userId, ...raw } = await currentPersonal(demoStudentId);
    void userId;
    await expect(updatePersonalData(docente, demoStudentId, raw)).rejects.toThrow(/secretaria/);
  });
});

describe("changing turma", () => {
  it("moves a new student's disciplinas to the other turma, and sets the regime", async () => {
    const id = await register("EI1-M1");
    const db = await getDb();
    const groups = await db.select().from(schema.classGroups).where(eq(schema.classGroups.code, "EI1-N1"));
    const night = groups[0];
    const r = await changeClassGroup(secretaria, id, { classGroupId: night.id, regime: "pos_laboral" });
    expect(r.changed).toBe(true);

    const rows = await db
      .select({ classGroupId: schema.offerings.classGroupId })
      .from(schema.offeringEnrollments)
      .innerJoin(schema.offerings, eq(schema.offerings.id, schema.offeringEnrollments.offeringId))
      .where(eq(schema.offeringEnrollments.studentId, id));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.classGroupId === night.id)).toBe(true);
    const [st] = await db.select().from(schema.students).where(eq(schema.students.id, id));
    expect(st.classGroupId).toBe(night.id);
    expect(st.regime).toBe("pos_laboral");

    // Another year's turma is refused.
    const [second] = await db.select().from(schema.classGroups).where(eq(schema.classGroups.code, "EI2-M1"));
    await expect(changeClassGroup(secretaria, id, { classGroupId: second.id, regime: "regular" })).rejects.toThrow(/2\.º ano/);
  });

  it("carries grades, attendance and an exam admission to the new turma, with a reason, and tells both docentes", async () => {
    const db = await getDb();
    const id = await register("EI1-M1");
    const day = await offeringsOf("EI1-M1");
    const night = await offeringsOf("EI1-N1");
    const from = day.get("EI101")!;
    const to = night.get("EI101")!;

    // Two lessons and a mark in EI101 with the day turma, and an admission to the exam.
    for (const [date, status] of [["2026-10-12", "presente"], ["2026-10-19", "falta"]] as const) {
      const [lesson] = await db
        .insert(schema.attendanceSessions)
        .values({ tenantId: secretaria.tenantId, offeringId: from.id, sessionDate: date, startsAt: "08:00", status: "submetida", submittedAt: new Date() })
        .returning();
      await db.insert(schema.attendanceRecords).values({ tenantId: secretaria.tenantId, sessionId: lesson.id, offeringId: from.id, studentId: id, sessionDate: date, status });
    }
    const [grade] = await db
      .insert(schema.grades)
      .values({ tenantId: secretaria.tenantId, gradeSheetId: from.sheetId, studentId: id, continuous: 13 })
      .returning();
    await db.insert(schema.examAdmissions).values({ tenantId: secretaria.tenantId, offeringId: from.id, studentId: id, reason: "Doença comprovada", grantedBy: secretaria.userId });

    // What the Secretaria sees before changing.
    const ctx = await getStudentEditContext(secretaria, id);
    expect(ctx!.recorded).toEqual([{ discipline: from.discipline, lessons: 2, graded: true, closed: false }]);

    const [nightGroup] = await db.select().from(schema.classGroups).where(eq(schema.classGroups.code, "EI1-N1"));
    const noReason = await changeClassGroup(secretaria, id, { classGroupId: nightGroup.id, regime: "pos_laboral" }).catch((e) => e);
    expect(noReason.fieldErrors.motivo).toMatch(/motivo/);

    const r = await changeClassGroup(secretaria, id, { classGroupId: nightGroup.id, regime: "pos_laboral", reason: "Começou a trabalhar de manhã" });
    expect(r.changed).toBe(true);

    const marks = await db.select().from(schema.attendanceRecords).where(eq(schema.attendanceRecords.studentId, id));
    expect(marks.map((m) => m.offeringId)).toEqual([to.id, to.id]);
    const [moved] = await db.select().from(schema.grades).where(eq(schema.grades.id, grade.id));
    expect(moved.gradeSheetId).toBe(to.sheetId);
    expect(moved.continuous).toBe(13);
    const trail = await db.select().from(schema.gradeAuditLog).where(eq(schema.gradeAuditLog.gradeId, grade.id));
    expect(trail.map((e) => [e.gradeSheetId, e.action, e.oldValue, e.newValue, e.reason])).toEqual(
      expect.arrayContaining([
        [from.sheetId, "transferencia", "EI1-M1", "EI1-N1", "Começou a trabalhar de manhã"],
        [to.sheetId, "transferencia", "EI1-M1", "EI1-N1", "Começou a trabalhar de manhã"],
      ]),
    );
    // The student sees both lessons under the night turma's EI101, marked as the day turma's; the roster counts them.
    const [me] = await db.select({ u: schema.users }).from(schema.students).innerJoin(schema.users, eq(schema.users.id, schema.students.userId)).where(eq(schema.students.id, id));
    const mine = await getMyOfferingAttendance({ userId: me.u.id, tenantId: me.u.tenantId, role: me.u.role, fullName: me.u.fullName, email: me.u.email }, to.id);
    expect(mine!.lessons.map((l) => [l.sessionDate, l.status, l.fromClass])).toEqual([
      ["2026-10-19", "falta", "EI1-M1"],
      ["2026-10-12", "presente", "EI1-M1"],
    ]);
    expect(mine!.summary.total).toBe(2);
    const roll = await getOfferingAttendance(secretaria, to.id);
    expect(roll!.roster.find((x) => x.studentId === id)!.carried).toEqual({ lessons: 2, from: ["EI1-M1"] });

    const [admission] = await db.select().from(schema.examAdmissions).where(eq(schema.examAdmissions.studentId, id));
    expect(admission.offeringId).toBe(to.id);

    const enrolled = await db.select({ offeringId: schema.offeringEnrollments.offeringId }).from(schema.offeringEnrollments).where(eq(schema.offeringEnrollments.studentId, id));
    expect(enrolled.map((e) => e.offeringId).sort()).toEqual([...night.values()].map((o) => o.id).sort());

    // Both docentes of EI101 are told; the log has the reason.
    const told = await db.select().from(schema.notifications).where(inArray(schema.notifications.href, [`/docente/presencas/${from.id}`, `/docente/presencas/${to.id}`]));
    expect(told.map((n) => n.title).sort()).toEqual([expect.stringMatching(/entrou na turma EI1-N1$/), expect.stringMatching(/saiu da turma EI1-M1$/)]);
    expect(told.find((n) => n.href?.endsWith(to.id))!.body).toMatch(/com 2 aulas registadas e notas/);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "estudante.turma_alterada"), eq(schema.auditLog.entityId, id)));
    expect(log.summary).toMatch(/passaram para a nova turma: .*\(2 aulas, notas, admissão a exame\).*Motivo: Começou a trabalhar de manhã/);
  });

  it("keeps a disciplina whose pauta is closed with the old turma, and refuses when the new turma's pauta was submitted", async () => {
    const db = await getDb();
    const day = await offeringsOf("EI1-M1");
    const night = await offeringsOf("EI1-N1");
    const [nightGroup] = await db.select().from(schema.classGroups).where(eq(schema.classGroups.code, "EI1-N1"));
    const setStatus = (sheetId: string, status: "rascunho" | "submetida" | "validada") =>
      db.update(schema.gradeSheets).set({ status }).where(eq(schema.gradeSheets.id, sheetId));

    const id = await register("EI1-M1");
    await db.insert(schema.grades).values({ tenantId: secretaria.tenantId, gradeSheetId: day.get("EI102")!.sheetId, studentId: id, continuous: 15 });
    await db.insert(schema.grades).values({ tenantId: secretaria.tenantId, gradeSheetId: day.get("EI103")!.sheetId, studentId: id, continuous: 9 });
    try {
      // EI102 already validated with the day turma: it stays there. EI103's counterpart was submitted: refused.
      await setStatus(day.get("EI102")!.sheetId, "validada");
      await setStatus(night.get("EI103")!.sheetId, "submetida");
      await expect(changeClassGroup(secretaria, id, { classGroupId: nightGroup.id, regime: "regular", reason: "Horário de trabalho" })).rejects.toThrow(
        /a pauta da turma EI1-N1 já foi submetida/,
      );

      await setStatus(night.get("EI103")!.sheetId, "rascunho");
      await changeClassGroup(secretaria, id, { classGroupId: nightGroup.id, regime: "regular", reason: "Horário de trabalho" });
      const enrolled = new Set(
        (await db.select({ offeringId: schema.offeringEnrollments.offeringId }).from(schema.offeringEnrollments).where(eq(schema.offeringEnrollments.studentId, id))).map(
          (e) => e.offeringId,
        ),
      );
      expect(enrolled.has(day.get("EI102")!.id)).toBe(true);
      expect(enrolled.has(night.get("EI102")!.id)).toBe(false);
      expect(enrolled.has(night.get("EI103")!.id)).toBe(true);
      expect(enrolled.has(day.get("EI103")!.id)).toBe(false);
    } finally {
      await setStatus(day.get("EI102")!.sheetId, "rascunho");
      await setStatus(night.get("EI103")!.sheetId, "rascunho");
    }
  });

  it("is refused while the old turma holds the student's grades or attendance and there is no turma to take them", async () => {
    const db = await getDb();
    const [st] = await db.select().from(schema.students).where(eq(schema.students.id, demoStudentId));
    const others = await db
      .select()
      .from(schema.classGroups)
      .where(and(eq(schema.classGroups.courseId, st.courseId), eq(schema.classGroups.yearOfStudy, st.currentYearOfStudy), ne(schema.classGroups.id, st.classGroupId!)));
    const target = others[0] ?? null;
    await expect(changeClassGroup(secretaria, demoStudentId, { classGroupId: target?.id ?? null, regime: st.regime })).rejects.toThrow(/notas ou presenças/);
  });
});

describe("the matrícula's status", () => {
  it("suspends with a reason, refuses changes meanwhile, annuls, and an annulment is final", async () => {
    const id = await register("EI1-M1");
    await expect(changeStudentStatus(secretaria, id, "suspenso", "")).rejects.toThrow(/motivo/);
    await changeStudentStatus(secretaria, id, "suspenso", "A pedido do estudante, por doença");

    const db = await getDb();
    const [st] = await db.select().from(schema.students).where(eq(schema.students.id, id));
    expect(st.status).toBe("suspenso");
    const [en] = await db.select().from(schema.enrollments).where(eq(schema.enrollments.studentId, id));
    expect(en.status).toBe("suspenso");
    await expect(changeClassGroup(secretaria, id, { classGroupId: null, regime: "regular" })).rejects.toThrow(/suspensa/);

    await changeStudentStatus(secretaria, id, "matriculado", "Regressou às aulas");
    await changeStudentStatus(secretaria, id, "anulado", "Desistiu do curso");
    await expect(changeStudentStatus(secretaria, id, "matriculado", "Quer voltar")).rejects.toThrow(/não passa a/);
    const log = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "estudante.estado"), eq(schema.auditLog.entityId, id)));
    expect(log).toHaveLength(3);
  });
});

describe("renewing the matrícula each year", () => {
  it("is refused for a year already enrolled, then done once for a new year, with that year's charges", async () => {
    const id = await register("EI1-M1");
    await expect(renewEnrolment(secretaria, id, { yearOfStudy: 2, classGroupId: null, generateFees: false })).rejects.toThrow(/já está feita/);

    // A new academic year begins.
    const db = await getDb();
    const [st] = await db.select().from(schema.students).where(eq(schema.students.id, id));
    await db.update(schema.academicYears).set({ isCurrent: false }).where(eq(schema.academicYears.tenantId, secretaria.tenantId));
    const [ay] = await db
      .insert(schema.academicYears)
      .values({ tenantId: secretaria.tenantId, label: "2030/2031", startsOn: "2030-10-01", endsOn: "2031-07-31", isCurrent: true })
      .returning();
    const [group] = await db
      .insert(schema.classGroups)
      .values({ tenantId: secretaria.tenantId, courseId: st.courseId, academicYearId: ay.id, yearOfStudy: 2, code: "EI2-M1-30", regime: "regular", shift: "manha" })
      .returning();
    await db.insert(schema.feePlans).values({
      tenantId: secretaria.tenantId,
      courseId: st.courseId,
      academicYearId: ay.id,
      enrollmentFeeCents: 2_500_000,
      monthlyFeeCents: 4_850_000,
      firstMonth: "2030-10",
      instalments: 10,
      dueDay: 10,
    });

    const ctx = await getStudentEditContext(secretaria, id);
    expect(ctx?.currentEnrolment).toBeNull();
    expect(ctx?.classGroups.map((g) => g.code)).toEqual(["EI2-M1-30"]);

    const toRenew = await listStudents(secretaria, { filter: "por_renovar" });
    expect(toRenew.academicYear).toBe("2030/2031");
    expect(toRenew.rows.map((r) => r.studentId)).toContain(id);

    await expect(renewEnrolment(secretaria, id, { yearOfStudy: 1, classGroupId: group.id, generateFees: false })).rejects.toThrow(StudentRecordError);
    const r = await renewEnrolment(secretaria, id, { yearOfStudy: 2, classGroupId: group.id, generateFees: true });
    expect(r).toMatchObject({ academicYear: "2030/2031", invoices: 11 });

    const [after] = await db.select().from(schema.students).where(eq(schema.students.id, id));
    expect(after).toMatchObject({ currentYearOfStudy: 2, classGroupId: group.id });
    const years = await db.select().from(schema.enrollments).where(eq(schema.enrollments.studentId, id));
    expect(years).toHaveLength(2);
    const charges = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.studentId, id), eq(schema.invoices.academicYearId, ay.id)));
    expect(charges.filter((c) => c.kind === "matricula")).toHaveLength(1);
    expect(charges.filter((c) => c.kind === "propina")).toHaveLength(10);

    await expect(renewEnrolment(secretaria, id, { yearOfStudy: 2, classGroupId: null, generateFees: false })).rejects.toThrow(/já está feita/);
    const left = await listStudents(secretaria, { filter: "por_renovar", page: 1 });
    expect(left.rows.map((r) => r.studentId)).not.toContain(id);
    expect(left.total).toBe(toRenew.total - 1);
  });
});

describe("the Secretaria's list", () => {
  it("pages through every student, and lists the suspended and annulled apart", async () => {
    const first = await listStudents(secretaria);
    expect(first.rows.length).toBe(Math.min(first.total, STUDENTS_PER_PAGE));
    const pages = Math.ceil(first.total / STUDENTS_PER_PAGE);
    const seen = new Set<string>();
    for (let p = 1; p <= pages; p++) for (const r of (await listStudents(secretaria, { page: p })).rows) seen.add(r.studentId);
    expect(seen.size).toBe(first.total);
    expect((await listStudents(secretaria, { page: pages + 1 })).rows).toEqual([]);

    const inactive = await listStudents(secretaria, { filter: "inactivos" });
    expect(inactive.rows.length).toBeGreaterThan(0); // suspended and annulled above
    expect(inactive.rows.every((r) => r.status !== "matriculado" && r.status !== "inscrito")).toBe(true);
  });
});
