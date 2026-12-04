import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleCheck, Printer } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getPaymentForStaff } from "@/lib/dal/finance";
import { reversePaymentAction } from "@/app/actions/finance";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { PrintButton } from "@/components/print-button";
import { ReceiptDocument } from "@/components/receipt";
import { siteOrigin } from "@/lib/origin";
import { Card, CardHeader } from "@/components/ui";
import { formatKz } from "@/lib/locale";
import { can } from "@/lib/permissions";

export const metadata = { title: "Recibo · Tesouraria" };

export default async function StaffReceiptPage({ params, searchParams }: PageProps<"/tesouraria/recibos/[id]">) {
  const viewer = await requirePermission("pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios");
  const { id } = await params;
  const { registado } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await getPaymentForStaff(viewer, id);
  if (!r) notFound();
  const { payment, invoice, institution, student, recordedByName } = r;
  const justRecorded = registado === "1" && payment.status === "valida";

  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/tesouraria/estudantes/${student.id}`}
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
        >
          <ArrowLeft className="size-4" /> Conta de {student.fullName}
        </Link>
        <PrintButton className="btn btn-primary">
          <Printer className="size-4" /> Imprimir recibo
        </PrintButton>
      </div>

      {justRecorded && (
        <p role="status" className="no-print rise mx-auto mb-4 flex max-w-2xl items-center gap-2 rounded-xl bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          <CircleCheck className="size-4 shrink-0" />
          Pagamento de {formatKz(payment.amountCents)} registado no recibo {payment.receiptNumber}. Imprima-o e entregue-o ao estudante.
        </p>
      )}

      <ReceiptDocument payment={payment} invoice={invoice} institution={institution} student={student} recordedByName={recordedByName} verifyAt={await siteOrigin()} />

      {payment.status === "valida" && can(viewer, "pagamentos.anular") && (
        <div className="no-print mx-auto mt-6 max-w-2xl">
          <Card>
            <CardHeader
              title="Anular este pagamento"
              subtitle="Para um pagamento registado por engano (valor, estudante ou cobrança errados). O recibo deixa de valer, a cobrança volta a ficar por pagar e o estudante é avisado. Nada é apagado."
            />
            <ActionForm
              action={reversePaymentAction.bind(null, payment.id, student.id)}
              submitLabel="Anular pagamento"
              pendingLabel="A anular…"
              variant="danger"
              confirm={`Anular o recibo ${payment.receiptNumber} de ${formatKz(payment.amountCents)}?`}
              className="grid gap-4 px-5 pb-5"
            >
              <FormField label="Motivo" hint="Fica no registo de actividade e é mostrado ao estudante.">
                <input name="reason" required minLength={5} maxLength={500} className="field" />
              </FormField>
            </ActionForm>
          </Card>
        </div>
      )}
    </>
  );
}
