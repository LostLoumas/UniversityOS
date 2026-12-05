import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { formatRate } from "@/lib/attendance";
import { can, canAny } from "@/lib/permissions";
import { AttendanceError, attendanceOffering, getAttendanceOverview, studentStanding } from "./attendance";
import { courseInScope, isCourseInScope } from "./scope";

/**
 * Admission to the exam despite absences
 *
 * A student below the attendance minimum is excluded from the época normal
 * exam (see `absenceExclusions`). The Secretaria (`presencas.gerir`, within
 * its âmbito) can admit them anyway, case by case, with a reason that stays
 * on record: illness with a medical note, a decision of the director. It can
 * also revoke that, with a reason. Both are possible only while the docente
 * is still entering the pauta (rascunho or devolvida): once it is submitted
 * the Secretaria returns it first, and once validated the exclusion is
 * decided. The student and the docente are told (not the reason); the
 * activity log keeps it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN: string[] = ["rascunho", "devolvida"];

function assertMayDecide(viewer: Viewer) {
  if (!can(viewer, "presencas.gerir")) throw new AttendanceError("Sem permissão para admitir estudantes ao exame.");
}

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/** The offering's época normal pauta, whose state decides whether admission can still change. */
async function normalSheet(db: Pick<DB, "select">, offeringId: string) {
  const [sheet] = await db
    .select({ id: s.gradeSheets.id, status: s.gradeSheets.status })
    .from(s.gradeSheets)
    .where(and(eq(s.gradeSheets.offeringId, offeringId), eq(s.gradeSheets.epoch, "normal")));
  return sheet ?? null;
}

function assertSheetOpen(sheet: { status: string } | null, discipline: string) {
  if (!sheet || OPEN.includes(sheet.status)) return;
  if (sheet.status === "submetida") {
    throw new AttendanceError(`A pauta de ${discipline} já foi submetida: devolva-a ao docente para poder mudar quem vai a exame.`);
  }
  throw new AttendanceError(`A pauta de ${discipline} já foi validada: a exclusão por faltas ficou decidida nela.`);
}

/**
 * The admissions page: those in force and the latest revoked (within the
 * viewer's âmbito), and the students who could be admitted now: below or
 * near the minimum this semester, not admitted yet, whose pauta is open.
 */
export async function getExamAdmissions(viewer: Viewer) {
  if (!canAny(viewer, ["presencas.consultar", "presencas.gerir"])) throw new AttendanceError("Sem permissão para consultar presenças.");
  const db = await getDb();
  const overview = await getAttendanceOverview(viewer, { risk: "risco" });
  const rowOf = new Map(overview.rows.map((r) => [`${r.offeringId}:${r.studentId}`, r]));

  const granter = alias(s.users, "granter");
  const revoker = alias(s.users, "revoker");
  const rows = await db
    .select({
      id: s.examAdmissions.id,
      offeringId: s.examAdmissions.offeringId,
      studentId: s.examAdmissions.studentId,
      reason: s.examAdmissions.reason,
      grantedAt: s.examAdmissions.grantedAt,
      grantedBy: granter.fullName,
      revokedAt: s.examAdmissions.revokedAt,
      revokedBy: revoker.fullName,
      revocationReason: s.examAdmissions.revocationReason,
      student: s.users.fullName,
      studentNumber: s.students.studentNumber,
      discipline: s.disciplines.name,
      classCode: s.classGroups.code,
      sheetStatus: sql<string | null>`(select gs.status from grade_sheets gs where gs.offering_id = ${s.examAdmissions.offeringId} and gs.epoch = 'normal' limit 1)`,
    })
    .from(s.examAdmissions)
    .innerJoin(s.students, eq(s.students.id, s.examAdmissions.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.offerings, eq(s.offerings.id, s.examAdmissions.offeringId))
    .innerJoin(s.disciplines, eq(s.disciplines.id, s.offerings.disciplineId))
    .innerJoin(s.classGroups, eq(s.classGroups.id, s.offerings.classGroupId))
    .innerJoin(granter, eq(granter.id, s.examAdmissions.grantedBy))
    .leftJoin(revoker, eq(revoker.id, s.examAdmissions.revokedBy))
    .where(and(eq(s.examAdmissions.tenantId, viewer.tenantId), courseInScope(viewer, s.disciplines.courseId)))
    .orderBy(desc(s.examAdmissions.grantedAt))
    .limit(300);

  const ids = [...new Set(overview.rows.filter((r) => !r.admitted).map((r) => r.offeringId))];
  const sheets = ids.length
    ? await db
        .select({ offeringId: s.gradeSheets.offeringId, status: s.gradeSheets.status })
        .from(s.gradeSheets)
        .where(and(inArray(s.gradeSheets.offeringId, ids), eq(s.gradeSheets.epoch, "normal")))
    : [];
  // No pauta yet counts as open, like in `assertSheetOpen`.
  const closed = new Set(sheets.filter((x) => !OPEN.includes(x.status)).map((x) => x.offeringId));

  return {
    mayDecide: can(viewer, "presencas.gerir"),
    policy: overview.policy,
    active: rows
      .filter((r) => !r.revokedAt)
      .map((r) => ({ ...r, rate: rowOf.get(`${r.offeringId}:${r.studentId}`)?.summary.rate ?? null, mayRevoke: !r.sheetStatus || OPEN.includes(r.sheetStatus) })),
    revoked: rows.filter((r) => r.revokedAt).slice(0, 30),
    candidates: overview.rows
      .filter((r) => !r.admitted && !closed.has(r.offeringId))
      .map((r) => ({
        offeringId: r.offeringId,
        studentId: r.studentId,
        label: `${r.fullName} (${r.studentNumber}) · ${r.discipline}, ${r.classCode} · ${formatRate(r.summary.rate)}${r.summary.standing === "limite" ? ", abaixo do mínimo" : ""}`,
      })),
  };
}

/** Admit a student to a disciplina's exam despite their absences. Returns the admission's id. */
export async function grantExamAdmission(viewer: Viewer, offeringId: string, studentId: string, reason: string) {
  assertMayDecide(viewer);
  const why = reason.trim().replace(/\s+/g, " ");
  if (why.length < 10) throw new AttendanceError("Indique o motivo e o documento que o comprova (por exemplo, o atestado médico).");
  if (why.length > 500) throw new AttendanceError("O motivo tem de ter no máximo 500 caracteres.");
  if (!UUID.test(offeringId) || !UUID.test(studentId)) throw new AttendanceError("Escolha o estudante e a disciplina da lista.");
  const db = await getDb();
  const off = await attendanceOffering(db, viewer.tenantId, offeringId);
  if (!off || !(await isCourseInScope(viewer, off.courseId, db))) throw new AttendanceError("Disciplina não encontrada.");
  const [student] = await db
    .select({ id: s.students.id, number: s.students.studentNumber, userId: s.students.userId, name: s.users.fullName })
    .from(s.offeringEnrollments)
    .innerJoin(s.students, eq(s.students.id, s.offeringEnrollments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.offeringEnrollments.offeringId, offeringId), eq(s.offeringEnrollments.studentId, studentId)));
  if (!student) throw new AttendanceError("O estudante não está inscrito nesta disciplina.");
  const sheet = await normalSheet(db, offeringId);
  assertSheetOpen(sheet, off.discipline);
  const { summary } = await studentStanding(db, viewer.tenantId, offeringId, studentId);
  if (summary.standing === "regular") throw new AttendanceError(`${student.name} tem ${formatRate(summary.rate)} de presenças em ${off.discipline}: não está em risco de exclusão.`);

  try {
    return await db.transaction(async (tx) => {
      // The pauta may have been submitted since it was read: lock it and check again.
      if (sheet) {
        const [locked] = await tx.select({ status: s.gradeSheets.status }).from(s.gradeSheets).where(eq(s.gradeSheets.id, sheet.id)).for("update");
        assertSheetOpen(locked, off.discipline);
      }
      const [row] = await tx
        .insert(s.examAdmissions)
        .values({ tenantId: viewer.tenantId, offeringId, studentId, reason: why, grantedBy: viewer.userId })
        .returning({ id: s.examAdmissions.id });
      const notices: (typeof s.notifications.$inferInsert)[] = [
        {
          tenantId: viewer.tenantId,
          userId: student.userId,
          kind: "presencas",
          title: `Admitido ao exame de ${off.discipline}`,
          body: `A Secretaria admitiu-o ao exame de ${off.discipline} apesar das faltas (${formatRate(summary.rate)} de presenças). Continue a ir às aulas.`,
          href: `/estudante/presencas/${offeringId}`,
        },
      ];
      if (off.lecturerUserId) {
        notices.push({
          tenantId: viewer.tenantId,
          userId: off.lecturerUserId,
          kind: "academico",
          title: `Admitido ao exame: ${off.discipline}`,
          body: `${student.name} (${student.number}) vai a exame de ${off.discipline}, turma ${off.classCode}, apesar das faltas, por decisão da Secretaria. Lance-lhe a nota de exame na pauta.`,
          href: sheet ? `/docente/pautas/${sheet.id}` : "/docente",
        });
      }
      await tx.insert(s.notifications).values(notices);
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "presenca.admissao_exame",
          entityType: "estudante",
          entityId: studentId,
          summary: `Admitiu ${student.name} (${student.number}) ao exame de ${off.discipline} (turma ${off.classCode}) com ${formatRate(summary.rate)} de presenças: ${why}`,
          metadata: { offeringId, rate: summary.rate },
        },
        tx,
      );
      return row.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AttendanceError(`${student.name} já está admitido ao exame de ${off.discipline}.`);
    throw e;
  }
}

/** Take back an admission: the student is excluded again if still below the minimum. */
export async function revokeExamAdmission(viewer: Viewer, admissionId: string, reason: string) {
  assertMayDecide(viewer);
  const why = reason.trim().replace(/\s+/g, " ");
  if (why.length < 5) throw new AttendanceError("Indique o motivo (fica no registo).");
  if (!UUID.test(admissionId)) throw new AttendanceError("Admissão não encontrada.");
  const db = await getDb();
  const [row] = await db
    .select({ admission: s.examAdmissions, name: s.users.fullName, number: s.students.studentNumber, userId: s.students.userId })
    .from(s.examAdmissions)
    .innerJoin(s.students, eq(s.students.id, s.examAdmissions.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .where(and(eq(s.examAdmissions.id, admissionId), eq(s.examAdmissions.tenantId, viewer.tenantId)));
  const off = row && (await attendanceOffering(db, viewer.tenantId, row.admission.offeringId));
  if (!row || !off || !(await isCourseInScope(viewer, off.courseId, db))) throw new AttendanceError("Admissão não encontrada.");
  const sheet = await normalSheet(db, off.offeringId);
  assertSheetOpen(sheet, off.discipline);

  await db.transaction(async (tx) => {
    if (sheet) {
      const [locked] = await tx.select({ status: s.gradeSheets.status }).from(s.gradeSheets).where(eq(s.gradeSheets.id, sheet.id)).for("update");
      assertSheetOpen(locked, off.discipline);
    }
    const done = await tx
      .update(s.examAdmissions)
      .set({ revokedAt: new Date(), revokedBy: viewer.userId, revocationReason: why })
      .where(and(eq(s.examAdmissions.id, admissionId), isNull(s.examAdmissions.revokedAt)))
      .returning({ id: s.examAdmissions.id });
    if (!done.length) throw new AttendanceError("Esta admissão já foi revogada.");
    const notices: (typeof s.notifications.$inferInsert)[] = [
      {
        tenantId: viewer.tenantId,
        userId: row.userId,
        kind: "presencas",
        title: `Admissão ao exame de ${off.discipline} revogada`,
        body: `A Secretaria revogou a sua admissão ao exame de ${off.discipline}. Se continuar abaixo do mínimo de presenças, fica excluído do exame. Fale com a Secretaria.`,
        href: `/estudante/presencas/${off.offeringId}`,
      },
    ];
    if (off.lecturerUserId) {
      notices.push({
        tenantId: viewer.tenantId,
        userId: off.lecturerUserId,
        kind: "academico",
        title: `Admissão ao exame revogada: ${off.discipline}`,
        body: `${row.name} (${row.number}) já não está admitido ao exame de ${off.discipline}, turma ${off.classCode}, por decisão da Secretaria.`,
        href: sheet ? `/docente/pautas/${sheet.id}` : "/docente",
      });
    }
    await tx.insert(s.notifications).values(notices);
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: "presenca.admissao_revogada",
        entityType: "estudante",
        entityId: row.admission.studentId,
        summary: `Revogou a admissão de ${row.name} (${row.number}) ao exame de ${off.discipline} (turma ${off.classCode}): ${why}`,
        metadata: { offeringId: off.offeringId, admissionId },
      },
      tx,
    );
  });
}

