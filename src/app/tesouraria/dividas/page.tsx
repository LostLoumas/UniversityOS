import Link from "next/link";
import { Download } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listDebtors } from "@/lib/dal/finance";
import { Card, EmptyState, PageHeader, Stat } from "@/components/ui";
import { formatDate, formatKz, formatPhone } from "@/lib/locale";

export const metadata = { title: "Dívidas · Tesouraria" };

export default async function DebtorsPage() {
  const viewer = await requirePermission("tesouraria.relatorios");
  const { today, rows, total } = await listDebtors(viewer);

  return (
    <>
      <PageHeader
        eyebrow="Tesouraria"
        title="Dívidas"
        description={`Estudantes com cobranças cujo prazo já passou, a ${formatDate(today)}. Pagamentos parciais e anulações já estão descontados.`}
        actions={
          rows.length > 0 && (
            <a href="/tesouraria/dividas/csv" className="btn btn-quiet" download>
              <Download size={16} /> Descarregar folha (CSV)
            </a>
          )
        }
      />

      <Card className="mb-4">
        <div className="grid gap-6 px-5 py-5 sm:grid-cols-2">
          <Stat label="Em atraso" value={<span className={total > 0 ? "text-fail" : ""}>{formatKz(total)}</span>} />
          <Stat label="Estudantes" value={rows.length} hint={rows.length === 500 ? "Mostram-se os 500 com mais dívida." : undefined} />
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Ninguém em atraso">Nenhum estudante tem cobranças com o prazo ultrapassado.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic">
              <thead>
                <tr>
                  <th>N.º</th>
                  <th>Nome</th>
                  <th>Curso</th>
                  <th>Telefone</th>
                  <th className="text-right">Cobranças</th>
                  <th>Desde</th>
                  <th className="text-right">Em atraso</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.studentId}>
                    <td className="font-mono text-[13px] tabular">{r.studentNumber}</td>
                    <td>
                      <Link href={`/tesouraria/estudantes/${r.studentId}`} className="font-medium hover:text-rio">
                        {r.fullName}
                      </Link>
                    </td>
                    <td className="text-ink-2">{r.course}</td>
                    <td className="tabular text-[13px] whitespace-nowrap text-ink-2">{formatPhone(r.phone)}</td>
                    <td className="text-right tabular">{r.charges}</td>
                    <td className="tabular">{formatDate(r.oldestDue)}</td>
                    <td className="text-right font-semibold text-fail tabular">{formatKz(r.overdue)}</td>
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
