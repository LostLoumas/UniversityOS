import "server-only";
import { and, count, eq, gt } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Viewer } from "@/lib/auth";
import { endSessionsExcept } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { fold } from "@/lib/locale";
import { hashPassword, verifyPasswordOrNothing } from "@/lib/password";
import { ROLE_LABEL } from "@/lib/permissions";
import { MIN_PASSWORD_LENGTH } from "@/lib/registration";
import { clearFailures, minutesBlocked, recordFailure, throttleKey } from "./throttle";
import { scopeName } from "./scope";

/** Wrong current passwords allowed in the throttling window before the form is refused. */
export const PASSWORD_CHANGE_LIMIT = 5;

/** What a person sees about their own account. */
export async function getOwnAccount(viewer: Viewer) {
  const db = await getDb();
  const [u] = await db
    .select({ email: s.users.email, fullName: s.users.fullName, role: s.users.role, createdAt: s.users.createdAt })
    .from(s.users)
    .where(and(eq(s.users.id, viewer.userId), eq(s.users.tenantId, viewer.tenantId)));
  const [{ n }] = await db
    .select({ n: count() })
    .from(s.sessions)
    .where(and(eq(s.sessions.userId, viewer.userId), gt(s.sessions.expiresAt, new Date())));
  return { ...u, roleLabel: ROLE_LABEL[u.role], scope: await scopeName(viewer), sessions: n };
}

export type PasswordChange = { current: string; next: string; confirm: string };

/**
 * Change one's own password. Needs the current one (wrong guesses are
 * throttled per account); the new one follows the activation rules. Every
 * other session of the account ends; this browser stays signed in.
 */
export async function changeOwnPassword(
  viewer: Viewer,
  keepSession: string | null,
  input: PasswordChange,
): Promise<{ ok: true; ended: number } | { ok: false; field?: keyof PasswordChange; error: string }> {
  const key = throttleKey("conta:palavra-passe", viewer.userId, PASSWORD_CHANGE_LIMIT);
  const wait = await minutesBlocked([key]);
  if (wait > 0) return { ok: false, error: `Demasiadas tentativas com a palavra-passe actual errada. Tente de novo dentro de ${wait} min.` };
  if (!input.current) return { ok: false, field: "current", error: "Indique a palavra-passe actual." };
  if (input.next.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, field: "next", error: `Deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.` };
  }
  if (input.next !== input.confirm) return { ok: false, field: "confirm", error: "Não coincide com a nova palavra-passe." };
  if (input.next === input.current) return { ok: false, field: "next", error: "Escolha uma palavra-passe diferente da actual." };

  const db = await getDb();
  const [u] = await db
    .select({ hash: s.users.passwordHash, bi: s.users.biNumber, number: s.students.studentNumber })
    .from(s.users)
    .leftJoin(s.students, eq(s.students.userId, s.users.id))
    .where(and(eq(s.users.id, viewer.userId), eq(s.users.tenantId, viewer.tenantId)));
  if (!u || !(await verifyPasswordOrNothing(input.current, u.hash))) {
    await recordFailure([key]);
    return { ok: false, field: "current", error: "A palavra-passe actual não está certa." };
  }
  if ((u.bi && fold(input.next) === fold(u.bi)) || (u.number && input.next === u.number)) {
    return { ok: false, field: "next", error: "Não use o BI nem o n.º de estudante." };
  }

  const passwordHash = await hashPassword(input.next);
  await db.update(s.users).set({ passwordHash }).where(eq(s.users.id, viewer.userId));
  await clearFailures(key);
  const ended = await endSessionsExcept(viewer.userId, keepSession);
  await recordAudit({
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action: "auth.palavra_passe",
    entityType: "utilizador",
    entityId: viewer.userId,
    summary: `Alterou a sua palavra-passe${ended ? ` e terminou ${ended === 1 ? "1 sessão noutro dispositivo" : `${ended} sessões noutros dispositivos`}` : ""}`,
  });
  return { ok: true, ended };
}

/** Sign out every other browser where this account is signed in. */
export async function endOwnOtherSessions(viewer: Viewer, keepSession: string | null) {
  const ended = await endSessionsExcept(viewer.userId, keepSession);
  if (ended) {
    await recordAudit({
      tenantId: viewer.tenantId,
      actorUserId: viewer.userId,
      action: "auth.sessoes_terminadas",
      entityType: "utilizador",
      entityId: viewer.userId,
      summary: `Terminou ${ended === 1 ? "1 sessão noutro dispositivo" : `${ended} sessões noutros dispositivos`}`,
    });
  }
  return ended;
}
