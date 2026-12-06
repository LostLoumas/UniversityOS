import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import type { AttendanceMark } from "@/lib/attendance";
import { MAX_FILE_BYTES } from "@/lib/uploads";
import {
  addJustificationFiles,
  createLesson,
  getJustificationFile,
  getMyOfferingAttendance,
  listJustifications,
  removeJustificationFile,
  requestJustification,
  reviewJustification,
  saveRollCall,
} from "./attendance";

/**
 * Documents attached to absence justification requests, against the seeded
 * demo university: EI204's Friday 08:00 slot has no lessons in the seed.
 */

let docente: Viewer;
let secretaria: Viewer;
let student: Viewer;
let classmate: Viewer;
let ei204: string;
let roster: { studentId: string; userId: string }[];
let myStudentId: string;

async function viewerFor(where: { email?: string; userId?: string }): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db
    .select()
    .from(schema.users)
    .where(where.email ? eq(schema.users.email, where.email) : eq(schema.users.id, where.userId!));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email, grants: u.grants ?? [] };
}

const pdf = (name = "atestado.pdf", size = 2000) => {
  const b = new Uint8Array(size);
  b.set(new TextEncoder().encode("%PDF-1.4\n"));
  return new File([b], name, { type: "application/pdf" });
};
const png = (name = "foto.png") => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], name, { type: "image/png" });
/** What a form sends when no file was chosen. */
const nothing = () => new File([], "undefined", { type: "application/octet-stream" });

/** A submitted Friday lesson where the demo student was absent; returns the absence's record id. */
async function absence(date: string) {
  const db = await getDb();
  const id = await createLesson(docente, ei204, { date, startsAt: "08:00" });
  const [{ v }] = await db.select({ v: schema.attendanceSessions.version }).from(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, id));
  await saveRollCall(docente, id, {
    version: v,
    marks: roster.map((r) => ({ studentId: r.studentId, status: (r.studentId === myStudentId ? "falta" : "presente") as AttendanceMark })),
    submit: true,
  });
  const [r] = await db
    .select({ id: schema.attendanceRecords.id })
    .from(schema.attendanceRecords)
    .where(and(eq(schema.attendanceRecords.sessionId, id), eq(schema.attendanceRecords.studentId, myStudentId)));
  return { lessonId: id, recordId: r.id };
}

async function requestOf(lessonId: string) {
  const mine = await getMyOfferingAttendance(student, ei204);
  return mine!.lessons.find((l) => l.sessionId === lessonId)!.request!;
}

beforeAll(async () => {
  const db = await getDb();
  docente = await viewerFor({ email: "docente@unipalanca.test" });
  secretaria = await viewerFor({ email: "academico@unipalanca.test" });
  student = await viewerFor({ email: "estudante@unipalanca.test" });
  const [o] = await db
    .select({ id: schema.offerings.id })
    .from(schema.offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .where(eq(schema.disciplines.code, "EI204"));
  ei204 = o.id;
  roster = await db
    .select({ studentId: schema.students.id, userId: schema.students.userId })
    .from(schema.offeringEnrollments)
    .innerJoin(schema.students, eq(schema.students.id, schema.offeringEnrollments.studentId))
    .where(eq(schema.offeringEnrollments.offeringId, ei204));
  myStudentId = roster.find((r) => r.userId === student.userId)!.studentId;
  classmate = await viewerFor({ userId: roster.find((r) => r.userId !== student.userId)!.userId });
});

describe("documents sent with a justification request", () => {
  let lessonId: string;
  let requestId: string;

  it("are kept with the request, as what their bytes say they are, and the Secretaria is told", async () => {
    const a = await absence("2026-10-09");
    lessonId = a.lessonId;
    await requestJustification(student, a.recordId, "Estive internado no Hospital Josina Machel.", [pdf("C:\\fakepath\\Atestado médico.PDF"), png(), nothing()]);
    const request = await requestOf(lessonId);
    requestId = request.id;
    expect(request.files.map((f) => [f.fileName, f.mimeType])).toEqual([
      ["Atestado médico.pdf", "application/pdf"],
      ["foto.png", "image/png"],
    ]);
    expect(request.files[0]).not.toHaveProperty("content");

    const db = await getDb();
    const [stored] = await db.select().from(schema.justificationFiles).where(eq(schema.justificationFiles.fileName, "foto.png"));
    expect([...stored.content]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect(stored.sizeBytes).toBe(11);
    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);

    const [note] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, secretaria.userId), eq(schema.notifications.title, "Pedido de justificação de falta")));
    expect(note.body).toMatch(/Com 2 documentos\.$/);

    const [listed] = (await listJustifications(secretaria)).filter((j) => j.id === requestId);
    expect(listed.files.map((f) => f.fileName)).toEqual(["Atestado médico.pdf", "foto.png"]);
  });

  it("are refused when they aren't a PDF, JPEG or PNG, too big, or too many, and then nothing is asked", async () => {
    const { lessonId: other, recordId } = await absence("2026-10-16");
    const disguised = new File([new TextEncoder().encode("<html><script>alert(1)</script></html>")], "atestado.pdf", { type: "application/pdf" });
    await expect(requestJustification(student, recordId, "Consulta médica no centro de saúde.", [disguised])).rejects.toThrow(/só se aceitam PDF, JPEG ou PNG/);
    await expect(requestJustification(student, recordId, "Consulta médica no centro de saúde.", [pdf("grande.pdf", MAX_FILE_BYTES + 1)])).rejects.toThrow(
      /o máximo é 4,0 MB/,
    );
    await expect(requestJustification(student, recordId, "Consulta médica no centro de saúde.", [pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf"), pdf("d.pdf")])).rejects.toThrow(
      /no máximo 3/,
    );
    const three = [1, 2, 3].map((i) => pdf(`${i}.pdf`, 3 * 1024 * 1024));
    await expect(requestJustification(student, recordId, "Consulta médica no centro de saúde.", three)).rejects.toThrow(/somam 9,0 MB/);
    const mine = await getMyOfferingAttendance(student, ei204);
    expect(mine!.lessons.find((l) => l.sessionId === other)!.request).toBeNull();
  });

  it("can be added and taken back by the student while the request is still to be decided, up to three", async () => {
    expect(await addJustificationFiles(student, requestId, [pdf("declaracao.pdf")])).toBe(1);
    await expect(addJustificationFiles(student, requestId, [png("outra.png")])).rejects.toThrow(/já tem 3 documentos/);
    await expect(addJustificationFiles(student, requestId, [nothing()])).rejects.toThrow(/Escolha o documento/);
    const files = (await requestOf(lessonId)).files;
    expect(files).toHaveLength(3);

    // Only by the student who sent them.
    await expect(addJustificationFiles(classmate, requestId, [png()])).rejects.toThrow(/não encontrado/);
    await expect(removeJustificationFile(classmate, files[2].id)).rejects.toThrow(/não encontrado/);

    await removeJustificationFile(student, files[2].id);
    expect((await requestOf(lessonId)).files.map((f) => f.fileName)).toEqual(["Atestado médico.pdf", "foto.png"]);
  });

  it("open for the student and for the Secretaria within its âmbito, whose opening is logged; for nobody else", async () => {
    const [first] = (await requestOf(lessonId)).files;
    const own = await getJustificationFile(student, first.id);
    expect(own?.mimeType).toBe("application/pdf");
    expect(own?.content.byteLength).toBe(2000);

    const db = await getDb();
    const logged = async () =>
      (await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "presenca.documento_consultado"), eq(schema.auditLog.entityId, requestId)))).length;
    expect(await logged()).toBe(0);
    expect((await getJustificationFile(secretaria, first.id))?.fileName).toBe("Atestado médico.pdf");
    expect(await logged()).toBe(1);

    expect(await getJustificationFile(docente, first.id)).toBeNull();
    expect(await getJustificationFile(classmate, first.id)).toBeNull();
    expect(await getJustificationFile({ ...secretaria, scopeCourseId: randomUUID() }, first.id)).toBeNull();
    expect(await getJustificationFile(secretaria, randomUUID())).toBeNull();
    expect(await getJustificationFile(secretaria, "../../etc/passwd")).toBeNull();
    expect(await logged()).toBe(1);
  });

  it("stay as they are once the request is decided, which the database enforces too", async () => {
    const files = (await requestOf(lessonId)).files;
    await reviewJustification(secretaria, requestId, "aceite", "Atestado conferido");
    await expect(addJustificationFiles(student, requestId, [png()])).rejects.toThrow(/já foi decidido/);
    await expect(removeJustificationFile(student, files[0].id)).rejects.toThrow(/já foi decidido/);

    const db = await getDb();
    await expect(db.delete(schema.justificationFiles).where(eq(schema.justificationFiles.id, files[0].id))).rejects.toThrow();
    await expect(db.update(schema.justificationFiles).set({ fileName: "outro.pdf" }).where(eq(schema.justificationFiles.id, files[0].id))).rejects.toThrow();
    expect((await requestOf(lessonId)).files).toHaveLength(2);
  });
});
