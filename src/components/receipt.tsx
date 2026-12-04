import type { ReactNode } from "react";
import { formatDateTime, formatKz, PAYMENT_METHOD_LABEL } from "@/lib/locale";
import { formatVerificationCode } from "@/lib/finance";
import type { schema } from "@/db";

type Payment = typeof schema.payments.$inferSelect;
type Invoice = typeof schema.invoices.$inferSelect;
type Institution = typeof schema.institutions.$inferSelect;

/**
 * A payment receipt (recibo), printed by the student or at the Tesouraria.
 * A reversed payment says so above everything else.
 */
export function ReceiptDocument({
  payment,
  invoice,
  institution,
  student,
  recordedByName,
  verifyAt,
}: {
  payment: Payment;
  invoice: Invoice;
  institution: Institution;
  student: { fullName: string; studentNumber: string; course: string; biNumber: string | null };
  /** Shown on the Tesouraria's copy. */
  recordedByName?: string | null;
  /** The portal's address, e.g. https://portal.unipalanca.ao, for the public check at /verificar. */
  verifyAt?: string;
}) {
  return (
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
        <Item label="Estudante" value={student.fullName} />
        <Item label="N.º de estudante" value={<span className="font-mono">{student.studentNumber}</span>} />
        <Item label="Curso" value={student.course} />
        <Item label="BI" value={<span className="font-mono">{student.biNumber ?? "—"}</span>} />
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

      <footer className="mt-10 flex flex-wrap items-end justify-between gap-4 text-[11px] text-ink-3">
        <p className="max-w-sm">
          Documento processado por computador. Valores em kwanzas (AOA). Emitido em {formatDateTime(new Date())}, hora de Luanda.
          {recordedByName && <> Registado por {recordedByName}.</>}
        </p>
        <p className="text-right">
          Código de verificação
          <span className="mt-0.5 block font-mono text-[13px] tracking-wider text-ink-2">
            {formatVerificationCode(payment.verificationCode)}
          </span>
          {verifyAt && <span className="mt-0.5 block">Confirme em {verifyAt.replace(/^https?:\/\//, "")}/verificar</span>}
        </p>
      </footer>
    </article>
  );
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">{value}</dd>
    </div>
  );
}
