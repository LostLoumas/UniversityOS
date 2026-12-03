import "server-only";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb, schema as s, type DB } from "@/db";
import type { Viewer } from "@/lib/auth";

/**
 * Âmbito: a person limited to one faculty or one course works only with the
 * pautas, students and fee plans of courses inside it. Every list and every
 * write in the academic area goes through these helpers.
 */

/** A condition restricting `courseId` to the viewer's scope, or undefined when not limited. */
export function courseInScope(viewer: Viewer, courseId: AnyPgColumn): SQL | undefined {
  if (viewer.scopeCourseId) return eq(courseId, viewer.scopeCourseId);
  if (viewer.scopeFacultyId) {
    return sql`${courseId} in (select c.id from courses c join departments d on d.id = c.department_id where d.faculty_id = ${viewer.scopeFacultyId})`;
  }
  return undefined;
}

export async function isCourseInScope(viewer: Viewer, courseId: string, db?: DB) {
  if (!viewer.scopeCourseId && !viewer.scopeFacultyId) return true;
  const conn = db ?? (await getDb());
  const [row] = await conn
    .select({ id: s.courses.id })
    .from(s.courses)
    .where(and(eq(s.courses.id, courseId), eq(s.courses.tenantId, viewer.tenantId), courseInScope(viewer, s.courses.id)));
  return !!row;
}

/** Human name of the scope, e.g. "Faculdade de Engenharia", or null for the whole university. */
export async function scopeName(subject: { tenantId: string; scopeFacultyId?: string | null; scopeCourseId?: string | null }) {
  const db = await getDb();
  if (subject.scopeCourseId) {
    const [c] = await db.select({ name: s.courses.name }).from(s.courses).where(eq(s.courses.id, subject.scopeCourseId));
    return c ? `Curso de ${c.name}` : null;
  }
  if (subject.scopeFacultyId) {
    const [f] = await db.select({ name: s.faculties.name }).from(s.faculties).where(eq(s.faculties.id, subject.scopeFacultyId));
    return f?.name ?? null;
  }
  return null;
}
