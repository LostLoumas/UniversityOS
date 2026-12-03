"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createSession, destroySession, getViewer, verifyPassword } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { homeFor } from "@/lib/permissions";

export type LoginState = { error?: string; email?: string };

const TENANT_SLUG = process.env.DEFAULT_TENANT_SLUG ?? "palanca";

export async function loginAction(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Indique o email institucional e a palavra-passe.", email };

  const db = await getDb();
  // Single-university deployment: the tenant comes from configuration. In a
  // multi-university deployment it would come from the request host.
  const [row] = await db
    .select({ user: schema.users })
    .from(schema.users)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.users.tenantId))
    .where(and(eq(schema.institutions.slug, TENANT_SLUG), eq(schema.users.email, email)))
    .limit(1);

  if (row && row.user.passwordHash === null) {
    return {
      error: "Esta conta ainda não foi activada. Use o código de activação que recebeu na secretaria.",
      email,
    };
  }
  if (!row?.user.passwordHash || !(await verifyPassword(password, row.user.passwordHash))) {
    if (row) {
      await recordAudit({
        tenantId: row.user.tenantId,
        actorUserId: null,
        action: "auth.falha",
        entityType: "utilizador",
        entityId: row.user.id,
        summary: `Palavra-passe errada para ${row.user.email}`,
      });
    }
    return { error: "Email ou palavra-passe incorrectos.", email };
  }
  if (row.user.status === "suspenso") {
    return { error: "Esta conta está suspensa. Contacte a administração da universidade.", email };
  }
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
