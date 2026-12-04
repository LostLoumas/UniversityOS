import Link from "next/link";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { cashSummary } from "@/lib/dal/finance";
import { addDays } from "@/lib/dal/fees";
import { PrintButton } from "@/components/print-button";
import { Card, CardHeader, EmptyState, PageHeader, Pill, Stat } from "@/components/ui";
import { formatDate, formatKz, PAYMENT_METHOD_LABEL, todayInLuanda } from "@/lib/locale";
import { can } from "@/lib/permissions";

export const metadata = { title: "Fecho de caixa · Tesouraria" };

const time = new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Luanda" });

export default async function CashClosingPage({ searchParams }: PageProps<"/tesouraria/caixa">) {
  const viewer = await requirePermission("pagamentos.registar", "tesouraria.relatorios");
  const sp = await searchParams;
  const today = todayInLuanda();
  const asked = typeof sp.dia === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.dia) && sp.dia <= today ? sp.dia : today;
  const everyone = can(viewer, "tesouraria.relatorios");
  const operador = everyone && typeof sp.operador === "string" && /^[0-9a-f-]{36}$/i.test(sp.operador) ? sp.operador : null;

  // The day for everyone gives the list of cashiers to choose from.
  const all = await cashSummary(viewer, { day: asked });
  const day = operador ? await cashSummary(viewer, { day: asked, cashierId: operador }) : all;
  const cashiers = [...new Map(all.issued.filter((r) => r.recordedBy).map((r) => [r.recordedBy!, r.recordedByName ?? ""])).entries()];
  const link = (d: string) => `/tesouraria/caixa?${new URLSearchParams({ dia: d, ...(operador ? { operador } : {}) })}`;
  const whose = everyone ? (operador ? cashiers.find(([id]) => id === operador)?.[1] ?? "um operador" : "toda a Tesouraria") : viewer.fullName;

  return (
    <>
      <PageHeader
        eyebrow="Tesouraria"
        title={`Fecho de caixa · ${formatDate(day.day)}`}
        description={`Pagamentos registados e anulações feitas neste dia, por ${whose}. Confira o total de cada meio com o dinheiro em caixa e os talões.`}
        actions={
          <PrintButton className="btn btn-quiet">
            <Printer size={16} /> Imprimir
          </PrintButton>
        }
      />

      <form className="no-print mb-4 flex flex-wrap items-end gap-3">
        <Link href={link(addDays(asked, -1))} className="btn btn-quiet h-10 px-3" aria-label="Dia anterior">
          <ChevronLeft size={16} />
        </Link>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Dia</span>
          <input type="date" name="dia" defaultValue={asked} max={today} className="field" />
        </label>
        {asked < today && (
          <Link href={link(addDays(asked, 1))} className="btn btn-quiet h-10 px-3" aria-label="Dia seguinte">
            <ChevronRight size={16} />
          </Link>
        )}
        {everyone && cashiers.length > 0 && (
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Operador</span>
            <select name="operador" defaultValue={operador ?? ""} className="field">
              <option value="">Todos</option>
              {cashiers.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn btn-primary h-10">Ver</button>
      </form>

      <Card className="mb-4">
        <div className="grid gap-6 px-5 py-5 sm:grid-cols-3">
          <Stat label="Recebido" value={formatKz(day.totalCents)} hint={`${day.received.length} ${day.received.length === 1 ? "recibo" : "recibos"}`} />
          <Stat
            label="Anulado neste dia"
            value={<span className={day.reversedCents > 0 ? "text-fail" : ""}>{formatKz(day.reversedCents)}</span>}
            hint={`${day.reversed.length} ${day.reversed.length === 1 ? "anulação" : "anulações"}`}
          />
          <Stat label="Em numerário" value={formatKz(day.byMethod.find((m) => m.key === "numerario")?.amountCents ?? 0)} hint="A conferir com a caixa" />
        </div>
      </Card>

      {day.received.length > 0 && (
        <div className="mb-4 grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title="Por meio de pagamento" />
            <Totals rows={day.byMethod.map((m) => ({ label: PAYMENT_METHOD_LABEL[m.key], ...m }))} total={day.totalCents} />
          </Card>
          {everyone && !operador && (
            <Card>
              <CardHeader title="Por operador" />
              <Totals rows={day.byCashier.map((c) => ({ label: c.key, ...c }))} total={day.totalCents} />
            </Card>
          )}
        </div>
      )}

      <Card className="mb-4">
        <CardHeader title="Recibos emitidos" subtitle="Todos os recibos do dia, por número. Os anulados não entram nos totais." />
        {day.issued.length === 0 ? (
          <EmptyState title="Nenhum pagamento registado neste dia" />
        ) : (
          <Movements rows={day.issued} at={(r) => r.recordedAt} />
        )}
      </Card>

      {day.reversed.length > 0 && (
        <Card>
          <CardHeader title="Anulações" subtitle="Pagamentos anulados neste dia, de qualquer data." />
          <Movements rows={day.reversed} at={(r) => r.reversedAt!} reason />
        </Card>
      )}
    </>
  );
}

function Totals({ rows, total }: { rows: { label: string; count: number; amountCents: number }[]; total: number }) {
  return (
    <table className="table-academic">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <td>{r.label}</td>
            <td className="text-right text-ink-3 tabular">{r.count}</td>
            <td className="text-right font-semibold tabular">{formatKz(r.amountCents)}</td>
          </tr>
        ))}
        <tr>
          <td className="font-semibold">Total</td>
          <td />
          <td className="text-right font-semibold tabular">{formatKz(total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

type Movement = Awaited<ReturnType<typeof cashSummary>>["issued"][number];

function Movements({ rows, at, reason = false }: { rows: Movement[]; at: (r: Movement) => Date; reason?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="table-academic">
        <thead>
          <tr>
            <th>Hora</th>
            <th>Recibo</th>
            <th>Estudante</th>
            <th>Meio</th>
            <th>Operador</th>
            <th className="text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="tabular">{time.format(at(r))}</td>
              <td>
                <Link href={`/tesouraria/recibos/${r.id}`} className="font-mono text-[13px] font-medium text-rio hover:text-rio-deep">
                  {r.receiptNumber}
                </Link>
                {!reason && r.reversedAt && (
                  <span className="mt-1 block">
                    <Pill t="fail">Anulado</Pill>
                  </span>
                )}
              </td>
              <td>
                {r.studentName}
                <span className="block text-[12px] text-ink-3">
                  <span className="font-mono">{r.studentNumber}</span> · {r.description}
                </span>
                {reason && r.reversalReason && <span className="block text-[12px] text-fail">Motivo: {r.reversalReason}</span>}
              </td>
              <td>
                {PAYMENT_METHOD_LABEL[r.method]}
                {r.transactionRef && <span className="block font-mono text-[12px] text-ink-3">{r.transactionRef}</span>}
              </td>
              <td className="text-[13px]">{r.recordedByName ?? "—"}</td>
              <td className={`text-right tabular ${reason ? "text-fail" : r.reversedAt ? "text-ink-3 line-through" : "font-semibold"}`}>{formatKz(r.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
