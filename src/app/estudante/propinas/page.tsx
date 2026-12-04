import Link from "next/link";
import { CircleAlert, Receipt } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getFinance } from "@/lib/dal/student";
import { Card, CardHeader, EmptyState, PageHeader, Pill, Segmented, Stat } from "@/components/ui";
import { formatDate, formatKz, PAYMENT_METHOD_LABEL } from "@/lib/locale";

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
        description="Valores em kwanzas (Kz). Pague por Multicaixa Express ou por referência."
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
        <Stat label="Total pago" value={formatKz(f.paidTotal)} hint={`${f.payments.filter((p) => p.payment.status === "valida").length} pagamentos`} />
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
