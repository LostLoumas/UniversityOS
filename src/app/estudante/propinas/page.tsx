import Link from "next/link";
import { CircleAlert, Receipt } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getFinance } from "@/lib/dal/student";
import { Card, CardHeader, EmptyState, PageHeader, Pill, Segmented, Stat } from "@/components/ui";
import { formatDate, formatKz, formatPhone, PAYMENT_METHOD_LABEL } from "@/lib/locale";
import { bankAccounts, formatIban } from "@/lib/bank";
import { fullPaymentKinds, type InvoiceKind } from "@/lib/finance";
import { CopyButton } from "@/components/copy-button";
import type { InstitutionSettings } from "@/db/schema";

export const metadata = { title: "Propinas" };

const VIEWS = [
  { key: "pagar", label: "Por pagar", href: "/estudante/propinas" },
  { key: "historico", label: "Pagamentos", href: "/estudante/propinas?vista=historico" },
];

export default async function PropinasPage({ searchParams }: PageProps<"/estudante/propinas">) {
  const viewer = await requireRole("student");
  const { vista } = await searchParams;
  const view = vista === "historico" ? "historico" : "pagar";
  const f = await getFinance(viewer);

  return (
    <>
      <PageHeader
        eyebrow="Conta corrente"
        title="Propinas"
        description="Valores em kwanzas (Kz). Paga-se na Tesouraria, com a referência de cada prestação."
      />

      <Card className="mb-4 grid grid-cols-2 gap-5 p-5 md:grid-cols-4 md:p-6">
        <Stat label="Por pagar" value={formatKz(f.outstandingTotal)} />
        <Stat
          label="Em atraso"
          value={<span className={f.overdueTotal ? "text-fail" : ""}>{formatKz(f.overdueTotal)}</span>}
        />
        <Stat
          label="Próximo prazo"
          value={f.nextDue ? formatDate(f.nextDue.dueDate) : "—"}
          hint={f.nextDue?.description}
        />
        <Stat label="Total pago" value={formatKz(f.paidTotal)} hint={paymentCount(f.payments.filter((p) => p.payment.status === "valida").length)} />
      </Card>

      {f.overdueTotal > 0 && (
        <div className="rise mb-4 flex items-start gap-3 rounded-[14px] border border-fail/20 bg-fail-soft px-4 py-3 text-[14px] text-fail">
          <CircleAlert className="mt-0.5 size-5 shrink-0" />
          <p>
            Tem <b>{formatKz(f.overdueTotal)}</b> com prazo ultrapassado. Valores em atraso podem impedir a inscrição em
            exames e a emissão de documentos.
          </p>
        </div>
      )}

      <Segmented items={VIEWS} active={view} />

      {view === "pagar" ? (
        <>
          <Card>
            <CardHeader title="Prestações em aberto" />
            {f.open.length === 0 ? (
              <EmptyState title="Tudo pago">Não tem valores em dívida.</EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {f.open.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{i.description}</p>
                      <p className="text-[12px] text-ink-3">
                        Referência <span className="font-mono">{i.reference}</span> · vence a {formatDate(i.dueDate)}
                      </p>
                    </div>
                    {i.overdue ? (
                      <Pill t="fail">Em atraso há {Math.abs(i.daysToDue)} dias</Pill>
                    ) : i.daysToDue <= 7 ? (
                      <Pill t="warn">{i.daysToDue === 0 ? "Vence hoje" : `Vence em ${i.daysToDue} dias`}</Pill>
                    ) : (
                      <Pill>Por pagar</Pill>
                    )}
                    <span className="w-36 text-right text-[16px] font-semibold tabular">{formatKz(i.outstanding)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {f.open.length > 0 && <HowToPay example={f.open[0].reference} institution={f.institution} />}
        </>
      ) : (
        <Card>
          <CardHeader title="Histórico de pagamentos" subtitle="Descarregue o recibo de cada pagamento." />
          {f.payments.length === 0 ? (
            <EmptyState title="Sem pagamentos registados" />
          ) : (
            <ul className="divide-y divide-line">
              {f.payments.map(({ payment: p, description }) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {description}
                      {p.status === "anulada" && (
                        <span className="ml-2 align-middle">
                          <Pill t="fail">Anulado</Pill>
                        </span>
                      )}
                    </p>
                    <p className="text-[12px] text-ink-3">
                      {formatDate(p.paidAt)} · {PAYMENT_METHOD_LABEL[p.method]} ·{" "}
                      <span className="font-mono">{p.receiptNumber}</span>
                    </p>
                  </div>
                  <span
                    className={`text-[15px] font-semibold tabular ${p.status === "anulada" ? "text-ink-3 line-through" : ""}`}
                  >
                    {formatKz(p.amountCents)}
                  </span>
                  <Link
                    href={`/estudante/propinas/recibo/${p.id}`}
                    className="btn btn-quiet h-9 px-3 text-[13px]"
                    aria-label={`Recibo ${p.receiptNumber}`}
                  >
                    <Receipt className="size-4" /> Recibo
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}

/**
 * How to pay: at the Tesouraria, or into one of the university's accounts
 * (when the administrator has given them) and then bring the proof, since the
 * Tesouraria records every payment by hand.
 */
function HowToPay({
  example,
  institution,
}: {
  example: string;
  institution: { phone: string | null; address: string | null; municipality: string | null; settings: InstitutionSettings } | undefined;
}) {
  const { address, municipality } = institution ?? {};
  const where = municipality && !address?.includes(municipality) ? [address, municipality].filter(Boolean).join(", ") : (address ?? "");
  const accounts = bankAccounts(institution?.settings);
  const whole = fullPaymentKinds(institution?.settings).map((k) => WHOLE_KIND[k]);
  return (
    <Card className="mt-4" id="como-pagar">
      <CardHeader title="Como pagar" subtitle="Todos os pagamentos passam pela Tesouraria da universidade." />
      <dl className="grid gap-x-6 gap-y-4 px-5 pb-5 text-[14px] md:grid-cols-2">
        <div>
          <dt className="font-semibold">Na Tesouraria</dt>
          <dd className="mt-0.5 text-ink-2">Em numerário ou com cartão Multicaixa (TPA). Recebe o recibo na hora.</dd>
        </div>
        <div>
          <dt className="font-semibold">Por transferência, depósito ou Multicaixa Express</dt>
          <dd className="mt-0.5 text-ink-2">
            {accounts.length === 0
              ? "Para a conta da universidade (peça os dados na Tesouraria). Depois entregue o comprovativo na Tesouraria."
              : `Para ${accounts.length === 1 ? "a conta" : "uma das contas"} da universidade, abaixo. Depois entregue o comprovativo na Tesouraria.`}
          </dd>
        </div>
        <div className="md:col-span-2">
          <dt className="font-semibold">Indique sempre a referência</dt>
          <dd className="mt-0.5 text-ink-2">
            A de cada prestação está na lista acima, por exemplo <span className="font-mono text-ink">{example}</span>
            {accounts.length > 0 ? ": escreva-a no descritivo da transferência ou no talão de depósito" : ""}. Assim o pagamento é lançado na
            prestação certa.
          </dd>
        </div>
        {whole.length > 0 && (
          <div className="md:col-span-2">
            <dt className="font-semibold">Pague por inteiro</dt>
            <dd className="mt-0.5 text-ink-2">
              A Tesouraria só aceita o valor em falta, de uma vez, para {whole.length === 1 ? whole[0] : `${whole.slice(0, -1).join(", ")} e ${whole.at(-1)}`}.
            </dd>
          </div>
        )}
      </dl>
      {accounts.length > 0 && (
        <ul className="divide-y divide-line border-t border-line" aria-label="Contas da universidade">
          {accounts.map((a) => (
            <li key={a.iban} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-ink-3">
                  {a.bank} · {a.holder}
                </p>
                <p className="font-mono text-[15px] tracking-wide text-ink tabular">{formatIban(a.iban)}</p>
              </div>
              <CopyButton value={a.iban} label="IBAN" />
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-5 py-4 text-[13px] text-ink-3">
        O pagamento aparece em <i>Pagamentos</i>, com o recibo, quando a Tesouraria o registar.
        {where && <> Tesouraria: {where}.</>}
        {institution?.phone && <> Telefone {formatPhone(institution.phone)}.</>}
      </p>
    </Card>
  );
}

/** The kinds of charge taken only in full, as a student reads them. */
const WHOLE_KIND: Record<InvoiceKind, string> = {
  propina: "as propinas",
  matricula: "a matrícula",
  inscricao: "a confirmação de matrícula",
  emolumento: "os emolumentos (documentos e taxas de exame)",
  multa: "as multas por atraso",
};

const paymentCount = (n: number) => `${n} ${n === 1 ? "pagamento" : "pagamentos"}`;
