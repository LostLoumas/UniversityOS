import type { ReactNode } from "react";
import { Download, Printer } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { treasuryReport, type Comparison, type ReportLine, type YearTotals } from "@/lib/dal/treasury-reports";
import { Card, CardHeader, EmptyState, PageHeader, Stat } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatDate, formatKz, formatMonth, INVOICE_KIND_LABEL, ordinalYear } from "@/lib/locale";

export const metadata = { title: "Relatórios · Tesouraria" };

/** Share of what was charged that is paid: "87 %"; a dash when nothing was charged. */
function rate(r: Pick<ReportLine, "chargedCents" | "paidCents">) {
  return r.chargedCents > 0 ? `${Math.floor((r.paidCents / r.chargedCents) * 100)} %` : "—";
}

export default async function TreasuryReportsPage({ searchParams }: PageProps<"/tesouraria/relatorios">) {
  const viewer = await requirePermission("tesouraria.relatorios");
  const { ano, curso } = await searchParams;
  const r = await treasuryReport(viewer, { academicYearId: typeof ano === "string" ? ano : null, courseId: typeof curso === "string" ? curso : null });
  const { year, course, total, today } = r;
  const query = year ? `?ano=${year.id}${course ? `&curso=${course.id}` : ""}` : "";

  return (
    <>
      <PageHeader
        eyebrow="Tesouraria"
        title="Relatórios"
        description={`As cobranças de um ano lectivo, por mês, por turma, por curso e por tipo, e o ano anterior ao lado, a ${formatDate(today)}. Pagamentos anulados não contam; cobranças anuladas aparecem à parte.`}
        actions={
          total && (
            <PrintButton className="btn btn-quiet">
              <Printer size={16} /> Imprimir
            </PrintButton>
          )
        }
      />

      <form className="no-print mb-4 flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Ano lectivo</span>
          <select name="ano" defaultValue={year?.id ?? ""} className="field">
            {r.years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label}
                {y.isCurrent ? " (actual)" : ""}
              </option>
            ))}
          </select>
        </label>
        {r.courses.length > 1 && (
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Curso</span>
            <select name="curso" defaultValue={course?.id ?? ""} className="field">
              <option value="">Todos os cursos</option>
              {r.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn btn-primary h-10">Ver</button>
      </form>

      {!total || total.charges + total.cancelledCents === 0 ? (
        <Card>
          <EmptyState title={year ? `Sem cobranças em ${year.label}` : "Ainda sem anos lectivos"}>
            {year ? "Não há propinas, matrículas, emolumentos ou multas lançadas neste ano lectivo." : "Os relatórios aparecem quando houver um ano lectivo com cobranças."}
          </EmptyState>
        </Card>
      ) : (
        <>
          <p className="mb-3 hidden text-[13px] text-ink-2 print:block">
            {year!.label}
            {course ? ` · ${course.name}` : " · Todos os cursos"}
          </p>
          <Card className="mb-4">
            <div className="grid gap-6 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Lançado" value={formatKz(total.chargedCents)} hint={`${total.charges} cobranças · ${total.students} estudantes`} />
              <Stat label="Pago" value={<span className="text-pass">{formatKz(total.paidCents)}</span>} hint={`${rate(total)} do lançado`} />
              <Stat
                label="Em dívida"
                value={formatKz(total.owedCents)}
                hint={
                  total.overdueCents > 0 ? <span className="font-semibold text-fail">{formatKz(total.overdueCents)} em atraso</span> : "Nada em atraso"
                }
              />
              <Stat
                label="Multas por atraso"
                value={formatKz(total.finesCents)}
                hint={total.cancelledCents > 0 ? `${formatKz(total.cancelledCents)} em cobranças anuladas` : "Nenhuma cobrança anulada"}
              />
            </div>
          </Card>

          {r.comparison && <CompareCard year={year!.label} total={total} comparison={r.comparison} today={today} csv={`/tesouraria/relatorios/csv${query}${query ? "&" : "?"}vista=comparacao`} />}

          <Card className="mb-4">
            <CardHeader
              title="Por mês"
              subtitle="Cada cobrança no mês do seu prazo. «Recebido» é o dinheiro que entrou nesse mês por cobranças deste ano, venha de que mês vier."
              action={<CsvLink href={`/tesouraria/relatorios/csv${query}${query ? "&" : "?"}vista=meses`} />}
            />
            <Table
              head={["Mês", "Lançado", "Pago", "", "Em dívida", "Em atraso", "Multas", "Recebido no mês"]}
              rows={r.months.map((m) => [
                <span key="m" className="font-medium whitespace-nowrap">
                  {formatMonth(m.month)}
                </span>,
                formatKz(m.chargedCents),
                formatKz(m.paidCents),
                <Bar key="b" line={m} />,
                formatKz(m.owedCents),
                <Overdue key="o" cents={m.overdueCents} />,
                formatKz(m.finesCents),
                <span key="r" title={`${m.payments} pagamentos`}>
                  {formatKz(m.receivedCents)}
                </span>,
              ])}
              foot={["Total", formatKz(total.chargedCents), formatKz(total.paidCents), <Bar key="b" line={total} />, formatKz(total.owedCents), <Overdue key="o" cents={total.overdueCents} />, formatKz(total.finesCents), formatKz(total.receivedCents)]}
            />
          </Card>

          <Card className="mb-4">
            <CardHeader
              title="Por turma"
              subtitle="A turma de cada estudante nesse ano: a sua, se for desse ano; senão, aquela em que fez mais disciplinas."
              action={<CsvLink href={`/tesouraria/relatorios/csv${query}${query ? "&" : "?"}vista=turmas`} />}
            />
            <Table
              head={["Turma", "Estudantes", "Lançado", "Pago", "", "Em dívida", "Em atraso", "Multas"]}
              rows={r.byTurma.map((t) => [
                t.code ? (
                  <span key="t">
                    <span className="font-mono font-medium">{t.code}</span>
                    <span className="block text-[12px] text-ink-3">
                      {t.course} · {ordinalYear(t.yearOfStudy!)}
                    </span>
                  </span>
                ) : (
                  <span key="t" className="text-ink-2">
                    Sem turma
                  </span>
                ),
                t.students,
                formatKz(t.chargedCents),
                formatKz(t.paidCents),
                <Bar key="b" line={t} />,
                formatKz(t.owedCents),
                <Overdue key="o" cents={t.overdueCents} />,
                formatKz(t.finesCents),
              ])}
            />
          </Card>

          <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
            <Card className="min-w-0">
              <CardHeader title="Por curso" action={<CsvLink href={`/tesouraria/relatorios/csv${query}${query ? "&" : "?"}vista=cursos`} />} />
              <Table
                head={["Curso", "Estudantes", "Lançado", "Pago", "", "Em dívida", "Em atraso"]}
                rows={r.byCourse.map((c) => [
                  <span key="c" className="font-medium">
                    {c.course}
                  </span>,
                  c.students,
                  formatKz(c.chargedCents),
                  formatKz(c.paidCents),
                  <Bar key="b" line={c} />,
                  formatKz(c.owedCents),
                  <Overdue key="o" cents={c.overdueCents} />,
                ])}
              />
            </Card>
            <Card className="min-w-0">
              <CardHeader title="Por tipo de cobrança" />
              <Table
                head={["Tipo", "Lançado", "Pago", ""]}
                rows={r.byKind.map((k) => [
                  <span key="k" className="font-medium">
                    {INVOICE_KIND_LABEL[k.kind]}
                  </span>,
                  formatKz(k.chargedCents),
                  formatKz(k.paidCents),
                  <Bar key="b" line={k} />,
                ])}
              />
            </Card>
          </div>
        </>
      )}
    </>
  );
}

/** "+12 %" against the earlier figure; a dash when there was nothing then. */
function change(now: number, then: number) {
  if (then === 0) return now === 0 ? "=" : "—";
  const pct = Math.round(((now - then) / then) * 100);
  return pct === 0 ? "=" : `${pct > 0 ? "+" : "−"}${Math.abs(pct)} %`;
}

/** The share paid, in points: "+5 p.p.". */
function points(now: YearTotals, then: YearTotals) {
  if (now.chargedCents === 0 || then.chargedCents === 0) return "—";
  const d = Math.round(((now.paidCents / now.chargedCents) * 100 - (then.paidCents / then.chargedCents) * 100) * 10) / 10;
  return d === 0 ? "=" : `${d > 0 ? "+" : "−"}${String(Math.abs(d)).replace(".", ",")} p.p.`;
}

/**
 * This year next to the one before: as it stood on the same date a year ago
 * while this one is under way (the fair comparison), and as it stands.
 */
function CompareCard({ year, total, comparison, today, csv }: { year: string; total: YearTotals; comparison: Comparison; today: string; csv: string }) {
  const { previous, atDate, previousAtDate, previousNow } = comparison;
  const base = previousAtDate ?? previousNow;
  const rows: [string, (t: YearTotals) => ReactNode, (a: YearTotals, b: YearTotals) => string][] = [
    ["Lançado", (t) => formatKz(t.chargedCents), (a, b) => change(a.chargedCents, b.chargedCents)],
    ["Pago", (t) => formatKz(t.paidCents), (a, b) => change(a.paidCents, b.paidCents)],
    ["Pago (%)", (t) => rate(t), points],
    ["Em dívida", (t) => formatKz(t.owedCents), (a, b) => change(a.owedCents, b.owedCents)],
    ["Em atraso", (t) => <Overdue cents={t.overdueCents} />, (a, b) => change(a.overdueCents, b.overdueCents)],
    ["Multas por atraso", (t) => formatKz(t.finesCents), (a, b) => change(a.finesCents, b.finesCents)],
    ["Recebido", (t) => formatKz(t.receivedCents), (a, b) => change(a.receivedCents, b.receivedCents)],
    ["Estudantes", (t) => t.students, (a, b) => change(a.students, b.students)],
  ];
  return (
    <Card className="mb-4">
      <CardHeader
        title={`Comparação com ${previous.label}`}
        subtitle={
          atDate
            ? `${previous.label} a ${formatDate(atDate)}, um ano antes de hoje: as cobranças lançadas, os pagamentos, as anulações e os prazos até esse dia. A diferença é contra essa data.`
            : `Os dois anos como estão a ${formatDate(today)}.`
        }
        action={<CsvLink href={csv} />}
      />
      <Table
        head={["Indicador", `${year}`, ...(atDate ? [`${previous.label} a ${formatDate(atDate)}`] : []), `${previous.label} hoje`, "Diferença"]}
        rows={rows.map(([label, show, diff]) => [
          <span key="l" className="font-medium">
            {label}
          </span>,
          show(total),
          ...(previousAtDate ? [show(previousAtDate)] : []),
          <span key="n" className="text-ink-2">
            {show(previousNow)}
          </span>,
          <span key="d" className="text-ink-2">
            {diff(total, base)}
          </span>,
        ])}
      />
    </Card>
  );
}

function CsvLink({ href }: { href: string }) {
  return (
    <a href={href} className="no-print btn btn-quiet h-9 px-3 text-[13px]" download>
      <Download size={15} /> CSV
    </a>
  );
}

function Overdue({ cents }: { cents: number }) {
  return cents > 0 ? <span className="font-semibold text-fail">{formatKz(cents)}</span> : <span className="text-ink-3">—</span>;
}

/** How much of the charged amount is paid: a thin bar and the percentage. */
function Bar({ line }: { line: Pick<ReportLine, "chargedCents" | "paidCents"> }) {
  const pct = line.chargedCents > 0 ? Math.min(100, (line.paidCents / line.chargedCents) * 100) : 0;
  return (
    <span className="flex min-w-24 items-center gap-2" aria-label={`${rate(line)} pago`}>
      <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
        <span className={`absolute inset-y-0 left-0 rounded-full ${pct >= 100 ? "bg-pass" : "bg-rio"}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="w-10 text-right text-[12px] text-ink-3 tabular">{rate(line)}</span>
    </span>
  );
}

function Table({ head, rows, foot }: { head: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  // First column is a label; the rest are figures, right-aligned (the bar column, with an empty heading, stays left).
  const align = (i: number) => (i === 0 || head[i] === "" ? "" : "text-right");
  return (
    <div className="overflow-x-auto">
      <table className="table-academic">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className={align(i)}>
                {h || <span className="sr-only">Percentagem paga</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i} className={`${align(i)} ${i > 0 ? "tabular whitespace-nowrap" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="font-semibold">
              {foot.map((cell, i) => (
                <td key={i} className={`border-t border-line-strong px-4 py-3 ${align(i)} ${i > 0 ? "tabular whitespace-nowrap" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
