/**
 * CSV for Excel or LibreOffice in Angola: semicolon-separated, UTF-8 with a
 * byte-order mark, decimal comma. Safe to import anywhere.
 */

/** Cents as a spreadsheet number in Portuguese: 4850000 → "48500,00". */
export const csvAmount = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Quote a cell; a leading = + - @ is neutralised so the sheet can't run it as a formula. */
export const csvCell = (v: string | number | null) => {
  const t = String(v ?? "");
  const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** A downloadable CSV response. */
export function csvResponse(rows: (string | number | null)[][], filename: string) {
  const body = rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
  return new Response(`﻿${body}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
