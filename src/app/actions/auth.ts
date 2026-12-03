"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createSession, destroySession, HOME_BY_ROLE, verifyPassword } from "@/lib/auth";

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
    return { error: "Email ou palavra-passe incorrectos.", email };
  }
  await createSession(row.user.id, row.user.tenantId);
  redirect(HOME_BY_ROLE[row.user.role]);
}

export async function logoutAction() {
  await destroySession();
  redirect("/entrar");
}
