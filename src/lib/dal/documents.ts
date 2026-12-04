import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import {
  averageOf,
  canTransition,
  cleanPurpose,
  DOCUMENT_KINDS,
  DOCUMENT_TRANSITIONS,
  OPEN_STATUSES,
  type DocumentAction,
  type DocumentContent,
  type DocumentKind,
  type DocumentStatus,
} from "@/lib/documents";
import { isPassing } from "@/lib/grading";
import { fold } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { courseInScope, isCourseInScope } from "./scope";
import { getFinance, getStudentProfile, publishedGradesOf } from "./student";

/**
 * Document requests (pedidos de documentos)
 *
 * - Students ask for a kind in DOCUMENT_KINDS, with an optional purpose; one
 *   open request per kind (unique index), none while propinas are overdue.
 * - The Secretaria (`documentos.emitir`, within its âmbito) takes the request
 *   in hand, issues it or refuses it with a reason, and records when the
 *   student collected it. Each step keeps who and when, goes to the activity
 *   log, and the student is told when it is ready or refused.
 * - Issuing freezes what the document says (`content`) and gives it a random
 *   verification code, which /verificar checks publicly.
 * - Every state change is conditional on the state the screen showed, so two
 *   people acting at once can't both issue the same request.
 */

export class DocumentError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUniqueViolation(e: unknown) {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

function assertMayProcess(viewer: Viewer) {
  if (!can(viewer, "documentos.emitir")) throw new DocumentError("Sem permissão para tratar pedidos de documentos.");
}

/* ───────────────────────── Students ───────────────────────── */

export async function requestDocument(viewer: Viewer, kind: string, purposeInput: string | null) {
  if (viewer.role !== "student") throw new DocumentError("Só os estudantes pedem documentos.");
  if (!(kind in DOCUMENT_KINDS) || !DOCUMENT_KINDS[kind as DocumentKind].requestable) {
    throw new DocumentError("Escolha um dos documentos da lista.");
  }
  const k = kind as DocumentKind;
  const finance = await getFinance(viewer);
  if (finance.overdueTotal > 0) throw new DocumentError("Regularize as propinas em atraso para pedir novos documentos.");

  const profile = await getStudentProfile(viewer);
  const db = await getDb();
  const purpose = cleanPurpose(purposeInput);
  const year = profile.period?.academicYear;
  const title = k === "certificado_notas" ? DOCUMENT_KINDS[k].label : `${DOCUMENT_KINDS[k].label}${year ? ` ${year}` : ""}`;
  try {
    return await db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(s.academicDocuments)
        .values({ tenantId: viewer.tenantId, studentId: profile.studentId, kind: k, title, purpose, status: "solicitado" })
        .returning({ id: s.academicDocuments.id });
      await recordAudit(
        {
          tenantId: viewer.tenantId,
          actorUserId: viewer.userId,
          action: "documento.pedido",
          summary: `Pediu ${DOCUMENT_KINDS[k].label.toLowerCase()}${purpose ? ` (${purpose})` : ""}`,
          entityType: "documento",
          entityId: doc.id,
        },
        tx,
      );
      return doc.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new DocumentError(`Já tem um pedido de ${DOCUMENT_KINDS[k].label.toLowerCase()} em curso. Aguarde que fique pronto.`);
    }
    throw e;
  }
}

/** The student's own requests, newest first. */
export async function getMyDocuments(viewer: Viewer) {
  const { studentId } = await getStudentProfile(viewer);
  const db = await getDb();
  return db
    .select({
      id: s.academicDocuments.id,
      kind: s.academicDocuments.kind,
      title: s.academicDocuments.title,
      purpose: s.academicDocuments.purpose,
      status: s.academicDocuments.status,
      requestedAt: s.academicDocuments.requestedAt,
      processedAt: s.academicDocuments.processedAt,
      issuedAt: s.academicDocuments.issuedAt,
      collectedAt: s.academicDocuments.collectedAt,
      rejectedAt: s.academicDocuments.rejectedAt,
      rejectionReason: s.academicDocuments.rejectionReason,
      /** Issued through this module, so there is a digital copy to show. */
      hasCopy: sql<boolean>`${s.academicDocuments.verificationCode} is not null`,
    })
    .from(s.academicDocuments)
    .where(and(eq(s.academicDocuments.tenantId, viewer.tenantId), eq(s.academicDocuments.studentId, studentId)))
    .orderBy(desc(s.academicDocuments.requestedAt));
}

/* ───────────────────────── Secretaria ───────────────────────── */

export type DocumentQueue = "abertos" | "prontos" | "concluidos";

const QUEUE_STATUSES: Record<DocumentQueue, DocumentStatus[]> = {
  abertos: [...OPEN_STATUSES],
  prontos: ["disponivel"],
  concluidos: ["levantado", "recusado"],
};

/** Requests in the viewer's âmbito: open ones oldest first (first come, first served), the rest newest first. */
export async function listDocumentRequests(viewer: Viewer, queue: DocumentQueue = "abertos", search = "") {
  assertMayProcess(viewer);
  const db = await getDb();
  const q = fold(search.trim());
  const rows = await db
    .select({
      id: s.academicDocuments.id,
      kind: s.academicDocuments.kind,
      title: s.academicDocuments.title,
      purpose: s.academicDocuments.purpose,
      status: s.academicDocuments.status,
      requestedAt: s.academicDocuments.requestedAt,
      processedAt: s.academicDocuments.processedAt,
      issuedAt: s.academicDocuments.issuedAt,
      collectedAt: s.academicDocuments.collectedAt,
      rejectedAt: s.academicDocuments.rejectedAt,
      studentName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      course: s.courses.name,
    })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .where(
      and(
        eq(s.academicDocuments.tenantId, viewer.tenantId),
        inArray(s.academicDocuments.status, QUEUE_STATUSES[queue]),
        courseInScope(viewer, s.students.courseId),
      ),
    )
    .orderBy(queue === "abertos" ? asc(s.academicDocuments.requestedAt) : desc(s.academicDocuments.requestedAt));
  const counts = await db
    .select({ status: s.academicDocuments.status, n: sql<number>`count(*)::int` })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .where(and(eq(s.academicDocuments.tenantId, viewer.tenantId), courseInScope(viewer, s.students.courseId)))
    .groupBy(s.academicDocuments.status);
  const n = (st: DocumentStatus[]) => counts.filter((c) => st.includes(c.status)).reduce((a, c) => a + c.n, 0);
  const found = q ? rows.filter((r) => fold(r.studentName).includes(q) || r.studentNumber.includes(q)) : rows;
  return { rows: found.slice(0, 200), more: found.length > 200, counts: { abertos: n(QUEUE_STATUSES.abertos), prontos: n(QUEUE_STATUSES.prontos), concluidos: n(QUEUE_STATUSES.concluidos) } };
}

async function loadRequest(db: DB, viewer: Viewer, id: string) {
  if (!UUID.test(id)) throw new DocumentError("Pedido não encontrado.");
  const [row] = await db
    .select({ doc: s.academicDocuments, courseId: s.students.courseId, studentUserId: s.students.userId })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .where(and(eq(s.academicDocuments.id, id), eq(s.academicDocuments.tenantId, viewer.tenantId)));
  if (!row) throw new DocumentError("Pedido não encontrado.");
  return row;
}

/** One request, for the Secretaria's page: the student, the steps taken and by whom. */
export async function getDocumentRequest(viewer: Viewer, id: string) {
  assertMayProcess(viewer);
  const db = await getDb();
  const { doc, courseId } = await loadRequest(db, viewer, id);
  if (!(await isCourseInScope(viewer, courseId, db))) throw new DocumentError("Este pedido está fora do seu âmbito.");

  const [student] = await db
    .select({
      fullName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      studentId: s.students.id,
      course: s.courses.name,
      yearOfStudy: s.students.currentYearOfStudy,
      classCode: s.classGroups.code,
      status: s.students.status,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(eq(s.students.id, doc.studentId));

  const actorIds = [doc.processedBy, doc.issuedBy, doc.collectedBy, doc.rejectedBy].filter((x): x is string => !!x);
  const actors = actorIds.length
    ? new Map(
        (await db.select({ id: s.users.id, name: s.users.fullName }).from(s.users).where(inArray(s.users.id, actorIds))).map((u) => [
          u.id,
          u.name,
        ]),
      )
    : new Map<string, string>();
  const who = (id: string | null) => (id ? (actors.get(id) ?? null) : null);

  return {
    doc,
    student,
    steps: {
      processed: doc.processedAt ? { at: doc.processedAt, by: who(doc.processedBy) } : null,
      issued: doc.issuedAt ? { at: doc.issuedAt, by: who(doc.issuedBy) } : null,
      collected: doc.collectedAt ? { at: doc.collectedAt, by: who(doc.collectedBy) } : null,
      rejected: doc.rejectedAt ? { at: doc.rejectedAt, by: who(doc.rejectedBy) } : null,
    },
  };
}

/** What the document will say, from the student's record as it stands now. Exported for the demo seed. */
export async function buildContent(db: DB, tenantId: string, studentId: string, kind: DocumentKind, purpose: string | null, issuer: string) {
  const [row] = await db
    .select({
      institution: {
        name: s.institutions.name,
        shortName: s.institutions.shortName,
        nif: s.institutions.nif,
        address: s.institutions.address,
        municipality: s.institutions.municipality,
        province: s.institutions.province,
      },
      fullName: s.users.fullName,
      studentNumber: s.students.studentNumber,
      biNumber: s.users.biNumber,
      course: s.courses.name,
      degree: s.courses.degree,
      faculty: s.faculties.name,
      yearOfStudy: s.students.currentYearOfStudy,
      classCode: s.classGroups.code,
      regime: s.students.regime,
    })
    .from(s.students)
    .innerJoin(s.users, eq(s.users.id, s.students.userId))
    .innerJoin(s.institutions, eq(s.institutions.id, s.students.tenantId))
    .innerJoin(s.courses, eq(s.courses.id, s.students.courseId))
    .innerJoin(s.departments, eq(s.departments.id, s.courses.departmentId))
    .innerJoin(s.faculties, eq(s.faculties.id, s.departments.facultyId))
    .leftJoin(s.classGroups, eq(s.classGroups.id, s.students.classGroupId))
    .where(and(eq(s.students.id, studentId), eq(s.students.tenantId, tenantId)));
  const [year] = await db
    .select({ label: s.academicYears.label })
    .from(s.academicYears)
    .where(and(eq(s.academicYears.tenantId, tenantId), eq(s.academicYears.isCurrent, true)))
    .limit(1);

  const { institution, ...student } = row;
  const content: DocumentContent = { institution, student, academicYear: year?.label ?? null, purpose, issuedBy: issuer };
  if (kind === "certificado_notas" || kind === "historico") {
    const all = await publishedGradesOf(db, tenantId, studentId);
    const concluded = all
      .filter((g) => kind === "historico" || isPassing(g.result))
      .sort((a, b) => a.academicYearStart.localeCompare(b.academicYearStart) || a.semesterNumber - b.semesterNumber || a.discipline.localeCompare(b.discipline, "pt"));
    content.grades = concluded.map((g) => ({
      code: g.disciplineCode,
      discipline: g.discipline,
      credits: g.credits,
      yearOfStudy: g.yearOfStudy,
      semester: g.semesterLabel,
      academicYear: g.academicYear,
      final: g.final,
      result: g.result,
    }));
    content.average = averageOf(concluded.filter((g) => isPassing(g.result)).map((g) => g.final));
    content.credits = concluded.filter((g) => isPassing(g.result)).reduce((n, g) => n + g.credits, 0);
  }
  return content;
}

function actionSummary(action: DocumentAction, title: string, student: string, reason: string) {
  switch (action) {
    case "iniciar":
      return `Começou a preparar: ${title}, de ${student}`;
    case "emitir":
      return `Emitiu: ${title}, de ${student}`;
    case "levantar":
      return `Entregou: ${title}, a ${student}`;
    case "recusar":
      return `Recusou o pedido de ${title.toLowerCase()} de ${student}: ${reason}`;
  }
}

/**
 * Move a request on. `expected` is the state the screen showed: if someone
 * else moved it meanwhile, nothing changes and the person is told.
 */
export async function actOnDocument(viewer: Viewer, id: string, action: DocumentAction, expected: DocumentStatus, note = "") {
  assertMayProcess(viewer);
  const db = await getDb();
  const { doc, courseId, studentUserId } = await loadRequest(db, viewer, id);
  if (!(await isCourseInScope(viewer, courseId, db))) throw new DocumentError("Este pedido está fora do seu âmbito.");
  if (doc.status !== expected || !canTransition(doc.status, action)) {
    throw new DocumentError("Este pedido mudou entretanto. Veja o estado actual antes de continuar.");
  }
  const reason = note.replace(/\s+/g, " ").trim();
  if (action === "recusar" && reason.length < 5) throw new DocumentError("Explique ao estudante porque é que o pedido foi recusado.");

  const now = new Date();
  const to = DOCUMENT_TRANSITIONS[action].to;
  const set: Partial<typeof s.academicDocuments.$inferInsert> = { status: to };
  if (action === "iniciar") Object.assign(set, { processedBy: viewer.userId, processedAt: now });
  if (action === "emitir") {
    Object.assign(set, {
      issuedBy: viewer.userId,
      issuedAt: now,
      // Taking it straight from "solicitado" counts as having prepared it too.
      processedBy: doc.processedBy ?? viewer.userId,
      processedAt: doc.processedAt ?? now,
      verificationCode: randomBytes(8).toString("hex").toUpperCase(),
      content: await buildContent(db, viewer.tenantId, doc.studentId, doc.kind, doc.purpose, viewer.fullName),
    });
  }
  if (action === "levantar") Object.assign(set, { collectedBy: viewer.userId, collectedAt: now });
  if (action === "recusar") Object.assign(set, { rejectedBy: viewer.userId, rejectedAt: now, rejectionReason: reason });

  await db.transaction(async (tx) => {
    const done = await tx
      .update(s.academicDocuments)
      .set(set)
      .where(and(eq(s.academicDocuments.id, doc.id), eq(s.academicDocuments.status, doc.status)))
      .returning({ id: s.academicDocuments.id });
    if (!done.length) throw new DocumentError("Este pedido mudou entretanto. Veja o estado actual antes de continuar.");

    const [student] = await tx.select({ name: s.users.fullName }).from(s.users).where(eq(s.users.id, studentUserId));
    await recordAudit(
      {
        tenantId: viewer.tenantId,
        actorUserId: viewer.userId,
        action: `documento.${action}`,
        summary: actionSummary(action, doc.title, student?.name ?? "estudante", reason),
        entityType: "documento",
        entityId: doc.id,
      },
      tx,
    );
    if (action === "emitir" || action === "recusar") {
      await tx.insert(s.notifications).values({
        tenantId: viewer.tenantId,
        userId: studentUserId,
        kind: "documentos",
        title: action === "emitir" ? `${doc.title}: pronto` : `${doc.title}: pedido recusado`,
        body:
          action === "emitir"
            ? "Já pode ver e imprimir a versão digital no portal. O original assinado levanta-se na Secretaria, com o BI."
            : reason,
        href: "/estudante/documentos",
      });
    }
  });
}

/* ───────────────────────── Issued documents ───────────────────────── */

/**
 * An issued document, to read and print: the student it belongs to, or the
 * Secretaria within its âmbito. Null when it doesn't exist, isn't issued, or
 * isn't theirs to see.
 */
export async function getIssuedDocument(viewer: Viewer, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const issuer = alias(s.users, "issuer");
  const [row] = await db
    .select({ doc: s.academicDocuments, studentUserId: s.students.userId, courseId: s.students.courseId, issuerName: issuer.fullName })
    .from(s.academicDocuments)
    .innerJoin(s.students, eq(s.students.id, s.academicDocuments.studentId))
    .leftJoin(issuer, eq(issuer.id, s.academicDocuments.issuedBy))
    .where(and(eq(s.academicDocuments.id, id), eq(s.academicDocuments.tenantId, viewer.tenantId)));
  if (!row || !row.doc.content || !row.doc.verificationCode) return null;
  if (row.doc.status !== "disponivel" && row.doc.status !== "levantado") return null;
  const mine = viewer.role === "student" && row.studentUserId === viewer.userId;
  if (!mine) {
    if (!can(viewer, "documentos.emitir")) return null;
    if (!(await isCourseInScope(viewer, row.courseId, db))) return null;
  }
  return {
    id: row.doc.id,
    kind: row.doc.kind,
    title: row.doc.title,
    issuedAt: row.doc.issuedAt!,
    verificationCode: row.doc.verificationCode,
    content: row.doc.content,
  };
}
