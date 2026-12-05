import type { NextRequest } from "next/server";
import { getViewer } from "@/lib/auth";
import { getAttendanceOverview, overviewFilters } from "@/lib/dal/attendance";
import { STANDING_LABEL } from "@/lib/attendance";
import { todayInLuanda } from "@/lib/locale";
import { canAny } from "@/lib/permissions";

/** Quote a cell; a leading = + - @ is neutralised so the sheet can't run it as a formula. */
const cell = (v: string | number | null) => {
  const t = String(v ?? "");
  const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** A percentage as a spreadsheet number in Portuguese: 0.8125 → "81,3". */
const percent = (rate: number | null) => (rate === null ? "" : (rate * 100).toFixed(1).replace(".", ","));

/** The attendance overview, with the page's filters, as a CSV for Excel or LibreOffice. */
export async function GET(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer || !canAny(viewer, ["presencas.consultar", "presencas.gerir"])) return new Response("Não autorizado.", { status: 403 });
  const { rows } = await getAttendanceOverview(viewer, overviewFilters(request.nextUrl.searchParams));
  const lines = [
    [
      "N.º de estudante",
      "Nome",
      "Curso",
      "Turma",
      "Disciplina",
      "Docente",
      "Aulas",
      "Presenças",
      "Atrasos",
      "Faltas",
      "Justificadas",
      "Faltas que contam",
      "Assiduidade (%)",
      "Situação",
      "Aulas previstas",
      "Pode faltar a mais",
    ],
    ...rows.map((r) => [
      r.studentNumber,
      r.fullName,
      r.course,
      r.classCode,
      r.discipline,
      r.lecturerName,
      r.summary.total,
      r.summary.presente,
      r.summary.atraso,
      r.summary.falta,
      r.summary.justificada,
      r.summary.effectiveAbsences,
      percent(r.summary.rate),
      r.summary.total ? STANDING_LABEL[r.summary.standing] : "Sem aulas",
      // Without a timetable there is nothing to count ahead by.
      r.allowance ? r.allowance.planned : "",
      r.allowance ? Math.max(r.allowance.left, 0) : "",
    ]),
  ].map((row) => row.map(cell).join(";"));
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="presencas-${todayInLuanda()}.csv"`,
      "cache-control": "no-store",
    },
  });
}
