"use server";

import { redirect } from "next/navigation";
import { formatVerificationCode, normalizeVerificationCode } from "@/lib/finance";

export type VerifyState = { error?: string; code?: string };

/** The code typed on /verificar, tidied into the result page's address. */
export async function verifyCodeAction(_: VerifyState, form: FormData): Promise<VerifyState> {
  const typed = String(form.get("code") ?? "").trim();
  const code = normalizeVerificationCode(typed);
  if (!code) {
    return {
      error: "O código tem 16 letras e números, em quatro grupos de quatro, como 3F9A-0C1B-77DE-42B1. Confira o fundo do recibo ou do documento.",
      code: typed,
    };
  }
  redirect(`/verificar/${formatVerificationCode(code)}`);
}
