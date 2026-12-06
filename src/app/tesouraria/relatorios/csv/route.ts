import type { NextRequest } from "next/server";
import { getViewer } from "@/lib/auth";
import { csvAmount, csvResponse } from "@/lib/csv";
import { treasuryReport, type YearTotals } from "@/lib/dal/treasury-reports";
import { formatDate, formatMonth } from "@/lib/locale";
import { can } from "@/lib/permissions";

const pct = (paid: number, charged: number) => (charged > 0 ? ((paid / charged) * 100).toFixed(1).replace(".", ",") : "");

/** The Tesouraria report as a CSV: `vista=meses` (default), `cursos`, `turmas` or `comparacao`, for `ano` and optionally `curso`. */
export async function GET(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer || !can(viewer, "tesouraria.relatorios")) return new Response("Não autorizado.", { status: 403 });
  const q = request.nextUrl.searchParams;
  const r = await treasuryReport(viewer, { academicYearId: q.get("ano"), courseId: q.get("curso") });
  if (!r.year) return new Response("Sem ano lectivo.", { status: 404 });
  const slug = `${r.year.label.replace("/", "-")}${r.course ? `-${r.course.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : ""}`;

  if (q.get("vista") === "turmas") {
    return csvResponse(
      [
        ["Turma", "Curso", "Ano", "Estudantes", "Lançado (Kz)", "Pago (Kz)", "Pago (%)", "Em dívida (Kz)", "Em atraso (Kz)", "Multas (Kz)", "Anulado (Kz)"],
        ...r.byTurma.map((t) => [
          t.code ?? "Sem turma",
          t.course ?? "",
          t.yearOfStudy ?? "",
          t.students,
          csvAmount(t.chargedCents),
          csvAmount(t.paidCents),
          pct(t.paidCents, t.chargedCents),
          csvAmount(t.owedCents),
          csvAmount(t.overdueCents),
          csvAmount(t.finesCents),
          csvAmount(t.cancelledCents),
        ]),
      ],
      `tesouraria-turmas-${slug}.csv`,
    );
  }
  if (q.get("vista") === "comparacao") {
    if (!r.comparison || !r.total) return new Response("Sem ano anterior para comparar.", { status: 404 });
    const { previous, atDate, previousAtDate, previousNow } = r.comparison;
    const columns = [
      { label: r.year.label, t: r.total },
      ...(atDate && previousAtDate ? [{ label: `${previous.label} a ${formatDate(atDate)}`, t: previousAtDate }] : []),
      { label: `${previous.label} hoje`, t: previousNow },
    ];
    const line = (label: string, f: (t: YearTotals) => string | number) => [label, ...columns.map((c) => f(c.t))];
    return csvResponse(
      [
        ["Indicador", ...columns.map((c) => c.label)],
        line("Lançado (Kz)", (t) => csvAmount(t.chargedCents)),
        line("Pago (Kz)", (t) => csvAmount(t.paidCents)),
        line("Pago (%)", (t) => pct(t.paidCents, t.chargedCents)),
        line("Em dívida (Kz)", (t) => csvAmount(t.owedCents)),
        line("Em atraso (Kz)", (t) => csvAmount(t.overdueCents)),
        line("Multas (Kz)", (t) => csvAmount(t.finesCents)),
        line("Anulado (Kz)", (t) => csvAmount(t.cancelledCents)),
        line("Recebido (Kz)", (t) => csvAmount(t.receivedCents)),
        line("Estudantes", (t) => t.students),
      ],
      `tesouraria-comparacao-${slug}.csv`,
    );
  }
  if (q.get("vista") === "cursos") {
    return csvResponse(
      [
        ["Curso", "Estudantes", "Lançado (Kz)", "Pago (Kz)", "Pago (%)", "Em dívida (Kz)", "Em atraso (Kz)", "Multas (Kz)", "Anulado (Kz)"],
        ...r.byCourse.map((c) => [
          c.course,
          c.students,
          csvAmount(c.chargedCents),
          csvAmount(c.paidCents),
          pct(c.paidCents, c.chargedCents),
          csvAmount(c.owedCents),
          csvAmount(c.overdueCents),
          csvAmount(c.finesCents),
          csvAmount(c.cancelledCents),
        ]),
      ],
      `tesouraria-cursos-${slug}.csv`,
    );
  }
  return csvResponse(
    [
      ["Mês", "Lançado (Kz)", "Pago (Kz)", "Pago (%)", "Em dívida (Kz)", "Em atraso (Kz)", "Multas (Kz)", "Anulado (Kz)", "Recebido no mês (Kz)", "Pagamentos no mês"],
      ...r.months.map((m) => [
        formatMonth(m.month),
        csvAmount(m.chargedCents),
        csvAmount(m.paidCents),
        pct(m.paidCents, m.chargedCents),
        csvAmount(m.owedCents),
        csvAmount(m.overdueCents),
        csvAmount(m.finesCents),
        csvAmount(m.cancelledCents),
        csvAmount(m.receivedCents),
        m.payments,
      ]),
    ],
    `tesouraria-meses-${slug}.csv`,
  );
}
