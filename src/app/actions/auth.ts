"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createSession, destroySession, getViewer } from "@/lib/auth";
import { verifyPasswordOrNothing } from "@/lib/password";
import { clientIp } from "@/lib/request";
import { clearFailures, LIMITS, minutesBlocked, recordFailure, throttleKey, WINDOW_MS } from "@/lib/dal/throttle";
import { recordAudit } from "@/lib/audit";
import { homeFor } from "@/lib/permissions";

export type LoginState = { error?: string; email?: string };

const TENANT_SLUG = process.env.DEFAULT_TENANT_SLUG ?? "palanca";

/** The same answer for an unknown email, a wrong password and an account not yet activated. */
const WRONG = "Email ou palavra-passe incorrectos. Primeiro acesso? Active a conta com o código da secretaria.";

const minutes = (n: number) => (n === 1 ? "1 minuto" : `${n} minutos`);

export async function loginAction(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Indique o email institucional e a palavra-passe.", email };

  const ip = await clientIp();
  const accountKey = throttleKey("entrada:conta", email, LIMITS.account);
  const keys = [accountKey, ...(ip ? [throttleKey("entrada:ip", ip, LIMITS.signInIp)] : [])];
  const wait = await minutesBlocked(keys);
  if (wait > 0) {
    return { error: `Demasiadas tentativas falhadas. Tente de novo dentro de ${minutes(wait)}.`, email };
  }

  const db = await getDb();
  // Single-university deployment: the tenant comes from configuration. In a
  // multi-university deployment it would come from the request host.
  const [row] = await db
    .select({ user: schema.users })
    .from(schema.users)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.users.tenantId))
    .where(and(eq(schema.institutions.slug, TENANT_SLUG), eq(schema.users.email, email)))
    .limit(1);

  if (!row || !(await verifyPasswordOrNothing(password, row.user.passwordHash))) {
    const failures = await recordFailure(keys);
    // One entry when a burst of failures starts and one when it locks the
    // account, rather than one per attempt, so the log cannot be flooded.
    if (row && (failures === 1 || failures === LIMITS.account)) {
      const locked = failures === LIMITS.account;
      await recordAudit({
        tenantId: row.user.tenantId,
        actorUserId: null,
        action: locked ? "auth.bloqueio" : "auth.falha",
        entityType: "utilizador",
        entityId: row.user.id,
        summary: locked
          ? `Entrada bloqueada por ${WINDOW_MS / 60_000} minutos para ${row.user.email} após ${failures} tentativas falhadas`
          : `Tentativa de entrada falhada para ${row.user.email}`,
      });
    }
    return { error: WRONG, email };
  }
  // Only someone who knows the password learns that the account is suspended.
  if (row.user.status === "suspenso") {
    return { error: "Esta conta está suspensa. Contacte a administração da universidade.", email };
  }
  await clearFailures(accountKey);
  await createSession(row.user.id, row.user.tenantId);
  await recordAudit({
    tenantId: row.user.tenantId,
    actorUserId: row.user.id,
    action: "auth.entrada",
    entityType: "utilizador",
    entityId: row.user.id,
    summary: "Entrou no portal",
  });
  redirect(homeFor(row.user));
}

export async function logoutAction() {
  const viewer = await getViewer();
  if (viewer) {
    await recordAudit({ tenantId: viewer.tenantId, actorUserId: viewer.userId, action: "auth.saida", summary: "Saiu do portal" });
  }
  await destroySession();
  redirect("/entrar");
}
