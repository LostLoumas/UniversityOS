import type { NextRequest } from "next/server";
import { getViewer } from "@/lib/auth";
import { csvAmount, csvResponse } from "@/lib/csv";
import { treasuryReport } from "@/lib/dal/treasury-reports";
import { formatMonth } from "@/lib/locale";
import { can } from "@/lib/permissions";

const pct = (paid: number, charged: number) => (charged > 0 ? ((paid / charged) * 100).toFixed(1).replace(".", ",") : "");

/** The Tesouraria report as a CSV: `vista=meses` (default) or `vista=cursos`, for `ano` and optionally `curso`. */
export async function GET(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer || !can(viewer, "tesouraria.relatorios")) return new Response("Não autorizado.", { status: 403 });
  const q = request.nextUrl.searchParams;
  const r = await treasuryReport(viewer, { academicYearId: q.get("ano"), courseId: q.get("curso") });
  if (!r.year) return new Response("Sem ano lectivo.", { status: 404 });
  const slug = `${r.year.label.replace("/", "-")}${r.course ? `-${r.course.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : ""}`;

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
