import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getReceipt } from "@/lib/dal/student";
import { PrintButton } from "@/components/print-button";
import { formatDateTime, formatKz, PAYMENT_METHOD_LABEL } from "@/lib/locale";

export const metadata = { title: "Recibo" };

export default async function ReciboPage({ params }: PageProps<"/estudante/propinas/recibo/[id]">) {
  const viewer = await requireRole("student");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await getReceipt(viewer, id);
  if (!r) notFound();
  const { payment, invoice, institution, profile } = r;

  return (
    <>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link
          href="/estudante/propinas?vista=historico"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
        >
          <ArrowLeft className="size-4" /> Pagamentos
        </Link>
        <PrintButton className="btn btn-primary">
          <Download className="size-4" /> Descarregar PDF
        </PrintButton>
      </div>

      <article className="card rise mx-auto max-w-2xl p-8 md:p-12">
        <header className="flex items-start justify-between gap-6 border-b border-line pb-6">
          <div>
            <p className="font-display text-[24px] font-medium">{institution.name}</p>
            <p className="mt-1 text-[12px] text-ink-3">
              NIF {institution.nif} · {institution.address}, {institution.municipality}, {institution.province}
            </p>
          </div>
          <div className="text-right">
            <p className="eyebrow">Recibo</p>
            <p className="mt-1 font-mono text-[15px]">{payment.receiptNumber}</p>
          </div>
        </header>

        {payment.status === "anulada" && (
          <p role="status" className="mt-6 rounded-xl bg-fail-soft px-4 py-3 text-[14px] font-semibold text-fail">
            Pagamento anulado em {formatDateTime(payment.reversedAt!)}. Este recibo não é válido.
            {payment.reversalReason && <span className="mt-1 block font-normal">Motivo: {payment.reversalReason}</span>}
          </p>
        )}

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 py-6 text-[14px]">
          <Item label="Estudante" value={profile.user.fullName} />
          <Item label="N.º de estudante" value={<span className="font-mono">{profile.studentNumber}</span>} />
          <Item label="Curso" value={profile.course} />
          <Item label="BI" value={<span className="font-mono">{profile.user.biNumber ?? "—"}</span>} />
          <Item label="Data do pagamento" value={formatDateTime(payment.paidAt)} />
          <Item label="Meio de pagamento" value={PAYMENT_METHOD_LABEL[payment.method]} />
          <Item label="Referência" value={<span className="font-mono">{invoice.reference}</span>} />
          <Item label="Transacção" value={<span className="font-mono">{payment.transactionRef ?? "—"}</span>} />
        </dl>

        <table className="table-academic border-y border-line">
          <thead>
            <tr>
              <th>Descrição</th>
              <th className="text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{invoice.description}</td>
              <td className="text-right tabular">{formatKz(payment.amountCents)}</td>
            </tr>
          </tbody>
        </table>
        <div className="flex items-baseline justify-between pt-5">
          <span className="text-[14px] font-semibold text-ink-2">Total pago</span>
          <span className="font-display text-[30px] tabular">{formatKz(payment.amountCents)}</span>
        </div>
        <p className="mt-10 text-[11px] text-ink-3">
          Documento processado por computador. Valores em kwanzas (AOA). Emitido em {formatDateTime(new Date())}, hora de
          Luanda.
        </p>
      </article>
    </>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">{value}</dd>
    </div>
  );
}
