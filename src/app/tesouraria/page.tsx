import Link from "next/link";
import { Search } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { cashSummary, findStudents } from "@/lib/dal/finance";
import { Card, CardHeader, EmptyState, PageHeader, Stat, TextLink } from "@/components/ui";
import { formatKz, ordinalYear } from "@/lib/locale";
import { can, canAny } from "@/lib/permissions";

export const metadata = { title: "Tesouraria" };

export default async function TesourariaPage({ searchParams }: PageProps<"/tesouraria">) {
  const viewer = await requirePermission("pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios");
  const { q } = await searchParams;
  const term = typeof q === "string" ? q.trim() : "";
  const [results, today] = await Promise.all([
    findStudents(viewer, term),
    canAny(viewer, ["pagamentos.registar", "tesouraria.relatorios"]) ? cashSummary(viewer) : null,
  ]);
  const everyone = can(viewer, "tesouraria.relatorios");

  return (
    <>
      <PageHeader
        eyebrow="Tesouraria"
        title="Receber um pagamento"
        description="Procure o estudante, escolha a cobrança e registe o valor recebido. O recibo sai numerado e pronto a imprimir."
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <Card>
          <div className="border-b border-line px-5 py-4">
            <form role="search" className="relative">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
              <input
                name="q"
                defaultValue={term}
                autoFocus
                placeholder="N.º de estudante, nome, BI ou email"
                aria-label="Procurar estudante"
                className="field pl-9"
              />
            </form>
          </div>
          {term.length < 2 ? (
            <EmptyState title="Procure um estudante">
              Escreva o n.º de estudante (por exemplo 2025), o nome, o BI ou o email institucional.
            </EmptyState>
          ) : results.length === 0 ? (
            <EmptyState title="Nenhum estudante encontrado">Confirme o número ou procure pelo nome.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-academic">
                <thead>
                  <tr>
                    <th>N.º</th>
                    <th>Nome</th>
                    <th>Curso</th>
                    <th className="text-right">Em atraso</th>
                    <th className="text-right">Por pagar</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.studentId}>
                      <td className="font-mono text-[13px] tabular">{r.studentNumber}</td>
                      <td>
                        <Link href={`/tesouraria/estudantes/${r.studentId}`} className="font-medium hover:text-rio">
                          {r.fullName}
                        </Link>
                        <span className="block font-mono text-[12px] text-ink-3">{r.biNumber}</span>
                      </td>
                      <td className="text-ink-2">
                        {r.course}
                        <span className="block text-[12px] text-ink-3">{ordinalYear(r.yearOfStudy)}</span>
                      </td>
                      <td className={`text-right tabular ${r.overdue > 0 ? "font-semibold text-fail" : "text-ink-3"}`}>
                        {r.overdue > 0 ? formatKz(r.overdue) : "—"}
                      </td>
                      <td className="text-right tabular">{r.outstanding > 0 ? formatKz(r.outstanding) : <span className="text-ink-3">Em dia</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {today && (
          <Card className="self-start">
            <CardHeader title="Hoje" subtitle={everyone ? "Recebido por toda a Tesouraria" : "Recebido por si"} />
            <div className="grid gap-4 px-5 pb-5">
              <Stat
                label="Recebido"
                value={formatKz(today.totalCents)}
                hint={`${today.received.length} ${today.received.length === 1 ? "recibo" : "recibos"}`}
              />
              {today.reversed.length > 0 && (
                <Stat label="Anulado" value={formatKz(today.reversedCents)} hint={`${today.reversed.length} ${today.reversed.length === 1 ? "anulação" : "anulações"}`} />
              )}
              <TextLink href="/tesouraria/caixa">Ver o fecho de caixa →</TextLink>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
