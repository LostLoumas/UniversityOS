import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { absenceExclusions, AttendanceError, getAttendanceOverview, getMyOfferingAttendance } from "./attendance";
import { getExamAdmissions, grantExamAdmission, revokeExamAdmission } from "./exam-admissions";
import { getSheetDetail, returnSheet, saveGrades, submitSheet } from "./grade-workflow";

/**
 * Admission to the exam despite absences, against the seeded demo university
 * in an in-memory PostgreSQL (PGlite). A student of Matemática Discreta
 * (EI204, pauta still in "rascunho") misses thirty lessons; the Secretaria
 * admits them, then takes it back.
 */

let secretaria: Viewer;
let lecturer: Viewer;
let sheetId: string;
let offeringId: string;
let absentee: { id: string; userId: string };
let regular: string;
let studentViewer: Viewer;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

async function viewerOf(userId: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  return viewerFor(u.email);
}

const REASON = "Internamento de 02/11 a 20/11/2026, atestado médico entregue na Secretaria.";

beforeAll(async () => {
  const db = await getDb();
  secretaria = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("docente@unipalanca.test");
  const [sheet] = await db
    .select({ id: schema.gradeSheets.id, offeringId: schema.gradeSheets.offeringId })
    .from(schema.gradeSheets)
    .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(and(eq(schema.disciplines.code, "EI204"), eq(schema.gradeSheets.epoch, "normal")));
  sheetId = sheet.id;
  offeringId = sheet.offeringId;
  const enrolled = await db
    .select({ id: schema.students.id, userId: schema.students.userId })
    .from(schema.offeringEnrollments)
    .innerJoin(schema.students, eq(schema.students.id, schema.offeringEnrollments.studentId))
    .where(eq(schema.offeringEnrollments.offeringId, offeringId));
  absentee = enrolled[0];
  regular = enrolled[1].id;
  studentViewer = await viewerOf(absentee.userId);

  // Thirty submitted lessons the student missed and everyone else attended.
  const sessions = await db
    .insert(schema.attendanceSessions)
    .values(
      Array.from({ length: 30 }, (_, i) => ({
        tenantId: lecturer.tenantId,
        offeringId,
        sessionDate: `2026-03-${String(i + 1).padStart(2, "0")}`,
        startsAt: "06:30",
        status: "submetida" as const,
        submittedAt: new Date(),
      })),
    )
    .returning();
  await db.insert(schema.attendanceRecords).values(
    sessions.flatMap((ses) =>
      enrolled.map((e) => ({
        tenantId: lecturer.tenantId,
        sessionId: ses.id,
        offeringId,
        studentId: e.id,
        sessionDate: ses.sessionDate,
        status: e.id === absentee.id ? ("falta" as const) : ("presente" as const),
      })),
    ),
  );
});

async function notices(userId: string, title: string) {
  const db = await getDb();
  return db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.title, title)));
}

describe("admission to the exam despite absences", () => {
  it("starts excluded, and is offered to the Secretaria", async () => {
    const db = await getDb();
    expect((await absenceExclusions(db, secretaria.tenantId, offeringId)).has(absentee.id)).toBe(true);
    const page = await getExamAdmissions(secretaria);
    expect(page.mayDecide).toBe(true);
    expect(page.candidates.some((c) => c.offeringId === offeringId && c.studentId === absentee.id)).toBe(true);
    expect(page.candidates.some((c) => c.offeringId === offeringId && c.studentId === regular)).toBe(false);
  });

  it("is decided only by the Secretaria, within its âmbito, with a reason", async () => {
    await expect(grantExamAdmission(lecturer, offeringId, absentee.id, REASON)).rejects.toThrow(/Sem permissão/);
    await expect(grantExamAdmission(studentViewer, offeringId, absentee.id, REASON)).rejects.toThrow(/Sem permissão/);
    await expect(getExamAdmissions(studentViewer)).rejects.toBeInstanceOf(AttendanceError);
    const elsewhere = { ...secretaria, scopeFacultyId: randomUUID() };
    await expect(grantExamAdmission(elsewhere, offeringId, absentee.id, REASON)).rejects.toThrow(/não encontrada/);
    expect((await getExamAdmissions(elsewhere)).candidates).toEqual([]);
    await expect(grantExamAdmission(secretaria, offeringId, absentee.id, "doente")).rejects.toThrow(/Indique o motivo/);
    await expect(grantExamAdmission(secretaria, offeringId, regular, REASON)).rejects.toThrow(/não está em risco/);
  });

  it("lifts the exclusion through the pauta, and tells the student and the docente (not the reason)", async () => {
    const db = await getDb();
    await grantExamAdmission(secretaria, offeringId, absentee.id, REASON);
    expect((await absenceExclusions(db, secretaria.tenantId, offeringId)).has(absentee.id)).toBe(false);

    const detail = await getSheetDetail(lecturer, sheetId);
    const row = detail.roster.find((r) => r.studentId === absentee.id)!;
    expect(row).toMatchObject({ excludedForAbsence: false, admittedDespiteAbsences: true });
    // The docente can now enter the exam grade.
    await saveGrades(lecturer, sheetId, [{ studentId: absentee.id, continuous: row.grade?.continuous ?? 11, exam: 12, examAbsent: false }], "Admitido a exame pela Secretaria");

    const [toStudent] = await notices(absentee.userId, "Admitido ao exame de Matemática Discreta");
    expect(toStudent).toMatchObject({ kind: "presencas", href: `/estudante/presencas/${offeringId}` });
    expect(toStudent.body).not.toContain("atestado");
    const [toLecturer] = await notices(lecturer.userId, "Admitido ao exame: Matemática Discreta");
    expect(toLecturer).toMatchObject({ kind: "academico", href: `/docente/pautas/${sheetId}` });
    expect(toLecturer.body).not.toContain("atestado");

    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "presenca.admissao_exame"), eq(schema.auditLog.entityId, absentee.id)));
    expect(log.summary).toContain(REASON);

    // Shown on the overview, the student's own page and the admissions page.
    const overview = await getAttendanceOverview(secretaria, { offeringId });
    expect(overview.rows.find((r) => r.studentId === absentee.id)?.admitted).toBe(true);
    expect((await getMyOfferingAttendance(studentViewer, offeringId))?.admitted).toBe(true);
    const page = await getExamAdmissions(secretaria);
    expect(page.active.find((a) => a.studentId === absentee.id)).toMatchObject({ reason: REASON, grantedBy: secretaria.fullName, mayRevoke: true });
    expect(page.candidates.some((c) => c.studentId === absentee.id && c.offeringId === offeringId)).toBe(false);
  });

  it("refuses a second admission for the same disciplina", async () => {
    await expect(grantExamAdmission(secretaria, offeringId, absentee.id, REASON)).rejects.toThrow(/já está admitido/);
  });

  it("cannot change once the pauta is submitted, until it is returned", async () => {
    const db = await getDb();
    const rows = (await getSheetDetail(lecturer, sheetId)).roster;
    await saveGrades(
      lecturer,
      sheetId,
      rows
        .filter((r) => r.grade?.exam == null && !r.grade?.examAbsent && !r.excludedForAbsence)
        .map((r) => ({ studentId: r.studentId, continuous: r.grade?.continuous ?? 11, exam: 12, examAbsent: false })),
      "",
    );
    await submitSheet(lecturer, sheetId);
    const [admission] = await db
      .select({ id: schema.examAdmissions.id })
      .from(schema.examAdmissions)
      .where(and(eq(schema.examAdmissions.offeringId, offeringId), eq(schema.examAdmissions.studentId, absentee.id)));
    await expect(revokeExamAdmission(secretaria, admission.id, "Atestado falso")).rejects.toThrow(/devolva-a ao docente/);
    expect((await getExamAdmissions(secretaria)).active.find((a) => a.id === admission.id)?.mayRevoke).toBe(false);

    await returnSheet(secretaria, sheetId, "Rever a admissão a exame");
    await expect(revokeExamAdmission(lecturer, admission.id, "Atestado falso")).rejects.toThrow(/Sem permissão/);
    await expect(revokeExamAdmission(secretaria, admission.id, "x")).rejects.toThrow(/Indique o motivo/);
    await revokeExamAdmission(secretaria, admission.id, "Atestado não confirmado pelo hospital");
    await expect(revokeExamAdmission(secretaria, admission.id, "Outra vez")).rejects.toThrow(/já foi revogada/);

    // Excluded again, and both are told.
    expect((await absenceExclusions(db, secretaria.tenantId, offeringId)).has(absentee.id)).toBe(true);
    const row = (await getSheetDetail(lecturer, sheetId)).roster.find((r) => r.studentId === absentee.id)!;
    expect(row).toMatchObject({ excludedForAbsence: true, admittedDespiteAbsences: false });
    expect(await notices(absentee.userId, "Admissão ao exame de Matemática Discreta revogada")).toHaveLength(1);
    expect(await notices(lecturer.userId, "Admissão ao exame revogada: Matemática Discreta")).toHaveLength(1);
    const page = await getExamAdmissions(secretaria);
    expect(page.revoked.find((a) => a.id === admission.id)).toMatchObject({ revocationReason: "Atestado não confirmado pelo hospital" });
    expect(page.active.some((a) => a.id === admission.id)).toBe(false);

    // The record stays: a new admission can be granted later.
    await grantExamAdmission(secretaria, offeringId, absentee.id, REASON);
    expect((await absenceExclusions(db, secretaria.tenantId, offeringId)).has(absentee.id)).toBe(false);
  });

  it("is refused on a validated pauta", async () => {
    const db = await getDb();
    const [validated] = await db
      .select({ offeringId: schema.gradeSheets.offeringId })
      .from(schema.gradeSheets)
      .innerJoin(schema.offerings, eq(schema.offerings.id, schema.gradeSheets.offeringId))
      .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
      .where(and(eq(schema.disciplines.code, "EI202"), eq(schema.gradeSheets.epoch, "normal")));
    const [someone] = await db
      .select({ id: schema.offeringEnrollments.studentId })
      .from(schema.offeringEnrollments)
      .where(eq(schema.offeringEnrollments.offeringId, validated.offeringId));
    await expect(grantExamAdmission(secretaria, validated.offeringId, someone.id, REASON)).rejects.toThrow(/já foi validada/);
  });
});
