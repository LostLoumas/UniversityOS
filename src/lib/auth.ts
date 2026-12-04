import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, gt, lt, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { canAny, homeFor, type Permission } from "@/lib/permissions";

const COOKIE = "uos_session";
/** A session lasts at most this long, however active. */
const SESSION_DAYS = 7;
/**
 * And ends after this long without a request: staff screens hold payments and
 * grades, so a staff session left open on a shared computer ends the same day.
 */
export const IDLE_HOURS = { staff: 8, student: 72 } as const;
const idleMs = (role: Role) => (role === "student" ? IDLE_HOURS.student : IDLE_HOURS.staff) * 3_600_000;
/** `last_seen_at` is written at most this often, not on every request. */
const SEEN_EVERY_MS = 5 * 60_000;

export type Role = (typeof schema.userRole.enumValues)[number];

export type Viewer = {
  userId: string;
  tenantId: string;
  role: Role;
  fullName: string;
  email: string;
  /** Permissions granted on top of the role (see src/lib/permissions.ts). */
  grants?: string[];
  /** Âmbito: set when the person is limited to one faculty or course. */
  scopeFacultyId?: string | null;
  scopeCourseId?: string | null;
};

export { hashPassword, verifyPassword } from "./password";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Delete sessions that can no longer be used: expired, or idle for longer than
 * any role allows. Run at every sign-in and by the daily task.
 */
export async function purgeSessions(now = new Date()) {
  const db = await getDb();
  const longestIdle = Math.max(IDLE_HOURS.staff, IDLE_HOURS.student) * 3_600_000;
  await db
    .delete(schema.sessions)
    .where(or(lt(schema.sessions.expiresAt, now), lt(schema.sessions.lastSeenAt, new Date(now.getTime() - longestIdle))));
}

/** The id (hash) of this browser's session, if it has one. */
export async function currentSessionId() {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? hashToken(token) : null;
}

/** End every session of a user except `keep` (this browser's). Returns how many ended. */
export async function endSessionsExcept(userId: string, keep: string | null) {
  const db = await getDb();
  const ended = await db
    .delete(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), keep ? ne(schema.sessions.id, keep) : undefined))
    .returning({ id: schema.sessions.id });
  return ended.length;
}

export async function createSession(userId: string, tenantId: string) {
  await purgeSessions();
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(schema.sessions).values({ id: hashToken(token), userId, tenantId, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token)));
  }
  jar.delete(COOKIE);
}

/** The signed-in user, or null. Deduplicated per request. */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  // Session checks (and the pages behind them) depend on the current time:
  // render them per request, never into the static shell.
  await io();
  const db = await getDb();
  const id = hashToken(token);
  const [found] = await db
    .select({
      lastSeenAt: schema.sessions.lastSeenAt,
      userId: schema.users.id,
      tenantId: schema.users.tenantId,
      role: schema.users.role,
      fullName: schema.users.fullName,
      email: schema.users.email,
      grants: schema.users.grants,
      scopeFacultyId: schema.users.scopeFacultyId,
      scopeCourseId: schema.users.scopeCourseId,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.id, id),
        eq(schema.sessions.tenantId, schema.users.tenantId),
        eq(schema.users.status, "activo"),
        gt(schema.sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!found) return null;
  const { lastSeenAt, ...viewer } = found;
  const now = Date.now();
  // Idle for too long: the session is over (the row goes at the next purge).
  if (now - lastSeenAt.getTime() > idleMs(viewer.role)) return null;
  if (now - lastSeenAt.getTime() > SEEN_EVERY_MS) {
    await db.update(schema.sessions).set({ lastSeenAt: new Date(now) }).where(eq(schema.sessions.id, id));
  }
  return viewer;
});

export const HOME_BY_ROLE: Record<Role, string> = {
  student: "/estudante",
  lecturer: "/docente",
  academic_admin: "/academico",
  finance: "/academico/propinas",
  institution_admin: "/admin",
};

/** Require a signed-in user with one of `roles`; otherwise redirect. */
export async function requireRole(...roles: Role[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/entrar");
  if (roles.length && !roles.includes(viewer.role)) redirect(homeFor(viewer));
  return viewer;
}

/** Require a signed-in user holding at least one of `permissions`; otherwise redirect home. */
export async function requirePermission(...permissions: Permission[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/entrar");
  if (!canAny(viewer, permissions)) redirect(homeFor(viewer));
  return viewer;
}
