import { requireRole } from "@/lib/auth";
import { csvTemplate } from "@/lib/registration";

/** The spreadsheet template. The BOM makes Excel open it as UTF-8 (accents intact). */
export async function GET() {
  await requireRole("academic_admin", "institution_admin");
  return new Response(`﻿${csvTemplate()}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="modelo-estudantes.csv"',
      "cache-control": "no-store",
    },
  });
}
