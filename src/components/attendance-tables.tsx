import Link from "next/link";
import { hhmm, type AbsenceAllowance, type AttendanceStanding, type AttendanceSummary } from "@/lib/attendance";
import { formatDate, WEEKDAYS } from "@/lib/locale";
import { isoWeekday } from "@/lib/attendance";
import { EmptyState, Pill } from "@/components/ui";
import { CountsLine, RateBar, RateFigure, StandingPill } from "./attendance-parts";

export const weekdayName = (date: string) => WEEKDAYS[isoWeekday(date)] ?? "Domingo";

type LessonRow = {
  id: string;
  sessionDate: string;
  startsAt: string;
  endsAt: string | null;
  kind: "teorica" | "pratica";
  topic: string | null;
  status: "rascunho" | "submetida";
  presente: number;
  atraso: number;
  falta: number;
  justificada: number;
};

/** The lessons of an offering, newest first, each linking to its roll call. */
export function LessonsTable({ lessons, hrefBase, empty }: { lessons: LessonRow[]; hrefBase: string; empty: string }) {
  if (!lessons.length) return <EmptyState title={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="table-academic min-w-[640px]">
        <thead>
          <tr>
            <th>Aula</th>
            <th>Sumário</th>
            <th className="text-right" title="Presentes">
              P
            </th>
            <th className="text-right" title="Atrasos">
              A
            </th>
            <th className="text-right" title="Faltas">
              F
            </th>
            <th className="text-right" title="Faltas justificadas">
              J
            </th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          {lessons.map((l) => (
            <tr key={l.id}>
              <td className="whitespace-nowrap">
                <Link href={`${hrefBase}/${l.id}`} className="font-medium text-rio hover:text-rio-deep">
                  {weekdayName(l.sessionDate)}, {formatDate(l.sessionDate)}
                </Link>
                <span className="block text-[12px] text-ink-3 tabular">
                  {hhmm(l.startsAt)}
                  {l.endsAt && `–${hhmm(l.endsAt)}`} · {l.kind === "pratica" ? "Prática" : "Teórica"}
                </span>
              </td>
              <td className="max-w-[280px] text-[13px] text-ink-2">{l.topic || <span className="text-ink-3">—</span>}</td>
              <td className="text-right tabular">{l.presente}</td>
              <td className="text-right tabular">{l.atraso}</td>
              <td className={`text-right tabular ${l.falta ? "font-semibold text-fail" : ""}`}>{l.falta}</td>
              <td className="text-right tabular">{l.justificada}</td>
              <td>{l.status === "rascunho" ? <Pill t="warn">Rascunho</Pill> : <Pill t="pass">Submetida</Pill>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Each student's attendance in one offering. */
export function RosterSummary({
  roster,
  minPercent,
  warningPercent,
}: {
  roster: {
    studentId: string;
    studentNumber: string;
    fullName: string;
    summary: AttendanceSummary;
    allowance?: AbsenceAllowance | null;
    /** Lessons taken in another turma before the student changed turma, counted here. */
    carried?: { lessons: number; from: string[] } | null;
  }[];
  minPercent: number;
  warningPercent: number;
}) {
  const counted = roster.some((r) => r.allowance);
  if (!roster.length) return <EmptyState title="Sem estudantes inscritos" />;
  return (
    <div className="overflow-x-auto">
      <table className="table-academic min-w-[680px]">
        <thead>
          <tr>
            <th>N.º</th>
            <th>Estudante</th>
            <th className="w-[140px]" aria-label="Assiduidade" />
            <th className="text-right">Assiduidade</th>
            <th>Situação</th>
            {counted && <th className="text-right">Pode faltar a mais</th>}
          </tr>
        </thead>
        <tbody>
          {roster.map((r) => (
            <tr key={r.studentId}>
              <td className="font-mono text-[13px]">{r.studentNumber}</td>
              <td>
                <span className="text-[14px] whitespace-nowrap">{r.fullName}</span>
                <CountsLine summary={r.summary} />
                {r.carried && (
                  <span className="block text-[12px] text-rio">
                    Inclui {r.carried.lessons} {r.carried.lessons === 1 ? "aula" : "aulas"} na turma {r.carried.from.join(", ")}
                  </span>
                )}
              </td>
              <td>
                <RateBar rate={r.summary.rate} minPercent={minPercent} warningPercent={warningPercent} />
              </td>
              <td className="text-right">
                <RateFigure rate={r.summary.rate} standing={r.summary.standing} />
              </td>
              <td>
                <StandingPill standing={r.summary.standing} lessons={r.summary.total} />
              </td>
              {counted && (
                <td className="text-right">
                  <AllowanceFigure allowance={r.allowance ?? null} standing={r.summary.standing} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * How many more lessons a student may miss by the end of the semester: a
 * number, "nenhuma", or that the minimum is out of reach. Below the minimum
 * now, the number is how many it can miss and still get back to it.
 */
export function AllowanceFigure({ allowance, standing = "regular" }: { allowance: AbsenceAllowance | null; standing?: AttendanceStanding }) {
  if (!allowance) return <span className="text-ink-3">—</span>;
  if (allowance.left < 0) return <span className="text-[13px] font-semibold text-fail">Já não chega ao mínimo</span>;
  const recovering = standing === "limite" && <span className="block text-[12px] text-fail">para recuperar o mínimo</span>;
  if (allowance.left === 0)
    return (
      <span className="text-[13px] font-semibold text-warn">
        Nenhuma aula{recovering}
      </span>
    );
  return (
    <span className="tabular">
      {allowance.left} {allowance.left === 1 ? "aula" : "aulas"}
      {recovering}
    </span>
  );
}
