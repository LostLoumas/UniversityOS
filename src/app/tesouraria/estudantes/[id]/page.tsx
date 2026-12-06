import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getStudentAccount } from "@/lib/dal/finance";
import { cancelInvoiceAction } from "@/app/actions/finance";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader, EmptyState, PageHeader, Pill, Stat } from "@/components/ui";
import { formatDate, formatDateTime, formatKz, ordinalYear, PAYMENT_METHOD_LABEL, todayInLuanda } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { PaymentForm } from "./payment-form";

export const metadata = { title: "Conta corrente · Tesouraria" };

export default async function StudentAccountPage({ params }: PageProps<"/tesouraria/estudantes/[id]">) {
  const viewer = await requirePermission("pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const account = await getStudentAccount(viewer, id);
  if (!account) notFound();
  const { student, invoices, open, payments } = account;
  const mayRecord = can(viewer, "pagamentos.registar");
  const cancellable = can(viewer, "facturas.anular") ? invoices.filter((i) => i.status !== "anulada" && i.paidCents === 0) : [];

  return (
    <>
      <div className="no-print mb-4">
        <Link href="/tesouraria" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" /> Procurar outro estudante
        </Link>
      </div>
      <PageHeader
        eyebrow="Conta corrente"
        title={student.fullName}
        description={
          <>
            <span className="font-mono">{student.studentNumber}</span> · {student.course} · {ordinalYear(student.yearOfStudy)}
            {student.classCode && <> · Turma {student.classCode}</>}
            {student.biNumber && (
              <>
                {" "}
                · BI <span className="font-mono">{student.biNumber}</span>
              </>
            )}
          </>
        }
      />

      <Card className="mb-4">
        <div className="grid gap-6 px-5 py-5 sm:grid-cols-3">
          <Stat label="Por pagar" value={formatKz(account.outstandingTotal)} hint={`${open.length} ${open.length === 1 ? "cobrança" : "cobranças"}`} />
          <Stat
            label="Em atraso"
            value={<span className={account.overdueTotal > 0 ? "text-fail" : ""}>{formatKz(account.overdueTotal)}</span>}
          />
          <Stat label="Total pago" value={formatKz(account.paidTotal)} hint={paymentCount(payments.filter((p) => p.payment.status === "valida").length)} />
        </div>
      </Card>

      {mayRecord && (
        <Card className="mb-4">
          <CardHeader title="Registar pagamento" subtitle="Escolha a cobrança. O recibo é numerado e o estudante é avisado no portal." />
          {open.length === 0 ? (
            <EmptyState title="Nada por pagar">Este estudante não tem cobranças em aberto.</EmptyState>
          ) : (
            <PaymentForm
              studentId={student.studentId}
              requestKey={randomUUID()}
              today={todayInLuanda()}
              accounts={account.bankAccounts}
              charges={open.map((i) => ({
                id: i.id,
                description: i.description,
                reference: i.reference,
                dueDate: i.dueDate,
                outstanding: i.outstanding,
                overdue: i.overdue,
                wholeOnly: i.wholeOnly,
              }))}
            />
          )}
        </Card>
      )}

      <Card className="mb-4">
        <CardHeader title="Cobranças" subtitle="Matrículas, propinas e multas, por prazo." />
        <div className="overflow-x-auto">
          <table className="table-academic">
            <thead>
              <tr>
                <th>Descrição</th>
                <th>Prazo</th>
                <th className="text-right">Valor</th>
                <th className="text-right">Pago</th>
                <th className="text-right">Falta</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id} className={i.status === "anulada" ? "text-ink-3" : undefined}>
                  <td>
                    <span className={i.status === "anulada" ? "line-through" : "font-medium"}>{i.description}</span>
                    <span className="block font-mono text-[12px] text-ink-3">{i.reference}</span>
                    {i.status === "anulada" && (
                      <span className="block text-[12px]">
                        Anulada{i.cancelledAt && <> em {formatDate(i.cancelledAt)}</>}
                        {i.cancelledByName && <> por {i.cancelledByName}</>}: {i.cancellationReason}
                      </span>
                    )}
                  </td>
                  <td className="tabular">{formatDate(i.dueDate)}</td>
                  <td className="text-right tabular">{formatKz(i.amountCents)}</td>
                  <td className="text-right tabular">{i.paidCents > 0 ? formatKz(i.paidCents) : "—"}</td>
                  <td className={`text-right tabular ${i.overdue ? "font-semibold text-fail" : ""}`}>
                    {i.outstanding > 0 ? formatKz(i.outstanding) : "—"}
                  </td>
                  <td>
                    <ChargeStatus status={i.status} overdue={i.overdue} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {cancellable.length > 0 && (
        <Card className="mb-4">
          <CardHeader
            title="Anular uma cobrança"
            subtitle="Só cobranças sem pagamentos. Uma multa por atraso da cobrança anulada é anulada com ela. Fica registado quem anulou e porquê."
          />
          <ActionForm
            action={cancelInvoiceAction.bind(null, student.studentId)}
            submitLabel="Anular cobrança"
            pendingLabel="A anular…"
            variant="danger"
            confirm="Anular esta cobrança? O estudante deixa de a ter de pagar."
            resetOnSuccess
            className="grid gap-4 px-5 pb-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Cobrança">
                <select name="invoiceId" required className="field" defaultValue="">
                  <option value="" disabled>
                    Escolha…
                  </option>
                  {cancellable.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.description} · {formatKz(i.amountCents)}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Motivo" hint="Por exemplo: bolsa integral, cobrança duplicada, desistência aprovada.">
                <input name="reason" required minLength={5} maxLength={500} className="field" />
              </FormField>
            </div>
          </ActionForm>
        </Card>
      )}

      <Card>
        <CardHeader title="Pagamentos" subtitle="Do mais recente para o mais antigo. Abra o recibo para o imprimir ou anular." />
        {payments.length === 0 ? (
          <EmptyState title="Sem pagamentos registados" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic">
              <thead>
                <tr>
                  <th>Recibo</th>
                  <th>Descrição</th>
                  <th>Pago em</th>
                  <th>Meio</th>
                  <th>Registado por</th>
                  <th className="text-right">Valor</th>
                </tr>
              </thead>
              <tbody>
                {payments.map(({ payment: p, description, recordedByName, reversedByName }) => (
                  <tr key={p.id} className={p.status === "anulada" ? "text-ink-3" : undefined}>
                    <td>
                      <Link href={`/tesouraria/recibos/${p.id}`} className="font-mono text-[13px] font-medium text-rio hover:text-rio-deep">
                        {p.receiptNumber}
                      </Link>
                      {p.status === "anulada" && (
                        <span className="mt-1 block">
                          <Pill t="fail">Anulado</Pill>
                        </span>
                      )}
                    </td>
                    <td>
                      {description}
                      {p.status === "anulada" && (
                        <span className="block text-[12px]">
                          Anulado em {formatDateTime(p.reversedAt!)}
                          {reversedByName && <> por {reversedByName}</>}: {p.reversalReason}
                        </span>
                      )}
                    </td>
                    <td className="tabular">{formatDate(p.paidAt)}</td>
                    <td>
                      {PAYMENT_METHOD_LABEL[p.method]}
                      {p.transactionRef && <span className="block font-mono text-[12px] text-ink-3">{p.transactionRef}</span>}
                    </td>
                    <td className="text-[13px]">{recordedByName ?? <span className="text-ink-3">Antes da Tesouraria</span>}</td>
                    <td className={`text-right tabular ${p.status === "anulada" ? "line-through" : "font-semibold"}`}>
                      {formatKz(p.amountCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function ChargeStatus({ status, overdue }: { status: string; overdue: boolean }) {
  if (status === "paga") return <Pill t="pass">Paga</Pill>;
  if (status === "anulada") return <Pill>Anulada</Pill>;
  if (overdue) return <Pill t="fail">Em atraso</Pill>;
  if (status === "parcial") return <Pill t="warn">Parcial</Pill>;
  return <Pill>Por pagar</Pill>;
}

const paymentCount = (n: number) => `${n} ${n === 1 ? "pagamento" : "pagamentos"}`;
