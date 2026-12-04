"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { cancelInvoice, FinanceError, PAYMENT_METHODS, recordPayment, reversePayment, type PaymentMethod } from "@/lib/dal/finance";
import type { FormState } from "@/lib/form-state";
import { parseKz } from "@/lib/finance";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

/** Pages that show a student's money: the Tesouraria's and the student's own. */
function refresh(studentId: string) {
  revalidatePath(`/tesouraria/estudantes/${studentId}`);
  revalidatePath("/tesouraria", "layout");
  revalidatePath("/estudante", "layout");
}

export async function recordPaymentAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pagamentos.registar");
  const studentId = str(form, "studentId");
  const amountCents = parseKz(str(form, "amount"));
  if (amountCents === null) return { error: "Valor inválido. Escreva, por exemplo, 48 500,00.", at: Date.now() };
  const method = str(form, "method") as PaymentMethod;
  if (!PAYMENT_METHODS.includes(method)) return { error: "Escolha o meio de pagamento.", at: Date.now() };

  let paymentId: string;
  try {
    const result = await recordPayment(viewer, {
      invoiceId: str(form, "invoiceId"),
      amountCents,
      method,
      transactionRef: str(form, "transactionRef"),
      paidOn: str(form, "paidOn"),
      requestKey: str(form, "requestKey"),
    });
    paymentId = result.paymentId;
  } catch (e) {
    if (e instanceof FinanceError) return { error: e.message, at: Date.now() };
    throw e;
  }
  refresh(studentId);
  redirect(`/tesouraria/recibos/${paymentId}?registado=1`);
}

export async function reversePaymentAction(paymentId: string, studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("pagamentos.anular");
  try {
    await reversePayment(viewer, paymentId, str(form, "reason"));
  } catch (e) {
    if (e instanceof FinanceError) return { error: e.message, at: Date.now() };
    throw e;
  }
  refresh(studentId);
  return { ok: "Pagamento anulado. O estudante foi avisado.", at: Date.now() };
}

export async function cancelInvoiceAction(studentId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("facturas.anular");
  const invoiceId = str(form, "invoiceId");
  if (!invoiceId) return { error: "Escolha a cobrança a anular.", at: Date.now() };
  let fines = 0;
  try {
    ({ finesCancelled: fines } = await cancelInvoice(viewer, invoiceId, str(form, "reason")));
  } catch (e) {
    if (e instanceof FinanceError) return { error: e.message, at: Date.now() };
    throw e;
  }
  refresh(studentId);
  return { ok: fines ? "Cobrança anulada, com a multa associada." : "Cobrança anulada.", at: Date.now() };
}
