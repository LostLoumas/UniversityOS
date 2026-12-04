"use server";

import { currentSessionId, requireRole } from "@/lib/auth";
import { changeOwnPassword, endOwnOtherSessions } from "@/lib/dal/account";
import type { FormState } from "@/lib/form-state";

const ANYONE = ["student", "lecturer", "academic_admin", "institution_admin", "finance"] as const;

export async function changeOwnPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireRole(...ANYONE);
  const result = await changeOwnPassword(viewer, await currentSessionId(), {
    current: String(form.get("current") ?? ""),
    next: String(form.get("next") ?? ""),
    confirm: String(form.get("confirm") ?? ""),
  });
  if (!result.ok) {
    return result.field ? { fieldErrors: { [result.field]: result.error }, at: Date.now() } : { error: result.error, at: Date.now() };
  }
  return {
    ok: result.ended
      ? `Palavra-passe alterada. ${result.ended === 1 ? "A sessão aberta noutro dispositivo terminou." : `As ${result.ended} sessões abertas noutros dispositivos terminaram.`}`
      : "Palavra-passe alterada.",
    at: Date.now(),
  };
}

export async function endOtherSessionsAction(_: FormState, _form: FormData): Promise<FormState> {
  void _form;
  const viewer = await requireRole(...ANYONE);
  const ended = await endOwnOtherSessions(viewer, await currentSessionId());
  return {
    ok: ended ? (ended === 1 ? "Terminou 1 sessão noutro dispositivo." : `Terminaram ${ended} sessões noutros dispositivos.`) : "Não havia sessões abertas noutros dispositivos.",
    at: Date.now(),
  };
}
