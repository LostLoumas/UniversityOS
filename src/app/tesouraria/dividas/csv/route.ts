import { getViewer } from "@/lib/auth";
import { listDebtors } from "@/lib/dal/finance";
import { can } from "@/lib/permissions";

/** Cents as a spreadsheet number in Portuguese: 4850000 → "48500,00". */
const amount = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** An Angolan number as written locally, "923 400 831": the sheet keeps it as text. */
const phone = (e164: string | null) => e164?.replace(/^\+244(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3") ?? "";

/** Quote a cell; a leading = + - @ is neutralised so the sheet can't run it as a formula. */
const cell = (v: string | number | null) => {
  const t = String(v ?? "");
  const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** The debtors list as a CSV for Excel or LibreOffice (semicolon-separated, UTF-8). */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer || !can(viewer, "tesouraria.relatorios")) return new Response("Não autorizado.", { status: 403 });
  const { today, rows } = await listDebtors(viewer);
  const lines = [
    ["N.º de estudante", "Nome", "Curso", "Telefone", "Cobranças em atraso", "Prazo mais antigo", "Em atraso (Kz)"],
    ...rows.map((r) => [r.studentNumber, r.fullName, r.course, phone(r.phone), r.charges, r.oldestDue, amount(r.overdue)]),
  ].map((row) => row.map(cell).join(";"));
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="dividas-${today}.csv"`,
      "cache-control": "no-store",
    },
  });
}
