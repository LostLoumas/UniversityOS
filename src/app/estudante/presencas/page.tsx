import { requireRole } from "@/lib/auth";
import { getAttendanceSummary, getStudentProfile } from "@/lib/dal/student";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";

export const metadata = { title: "Presenças" };

/** Minimum attendance commonly required to sit the exam. */
const MIN_RATE = 0.75;

export default async function PresencasPage() {
  const viewer = await requireRole("student");
  const [profile, rows] = await Promise.all([getStudentProfile(viewer), getAttendanceSummary(viewer)]);
  const totals = rows.reduce(
    (a, r) => ({ present: a.present + r.presente + r.justificada, total: a.total + r.total, falta: a.falta + r.falta }),
    { present: 0, total: 0, falta: 0 },
  );
  const overall = totals.total ? totals.present / totals.total : 1;

  return (
    <>
      <PageHeader
        eyebrow={profile.period ? `${profile.period.academicYear} · ${profile.period.semester}` : "Presenças"}
        title="Presenças"
        description={`Assiduidade mínima de ${Math.round(MIN_RATE * 100)}% por disciplina para ser admitido(a) a exame.`}
      />
      <Card className="mb-4 flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-5">
        <div>
          <p className="eyebrow">Assiduidade global</p>
          <p className="mt-1 font-display text-[44px] leading-none tabular">{Math.round(overall * 100)}%</p>
        </div>
        <div className="text-[14px] text-ink-2">
          <p>
            <b className="text-ink tabular">{totals.present}</b> presenças em <b className="text-ink tabular">{totals.total}</b> aulas
          </p>
          <p>
            <b className="text-fail tabular">{totals.falta}</b> faltas injustificadas
          </p>
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Sem registos de presença" />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const pct = Math.round(r.rate * 100);
              const risk = r.rate < MIN_RATE;
              return (
                <li key={r.offeringId} className="px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium">{r.discipline}</p>
                    <span className="flex items-center gap-2">
                      {risk && <Pill t="fail">Abaixo do mínimo</Pill>}
                      <span className={`text-[17px] font-semibold tabular ${risk ? "text-fail" : "text-ink"}`}>{pct}%</span>
                    </span>
                  </div>
                  <div className="relative mt-3 h-1.5 rounded-full bg-sunken">
                    <div
                      className={`ruler-fill absolute inset-y-0 left-0 rounded-full ${risk ? "bg-fail" : "bg-pass"}`}
                      style={{ width: `${pct}%` }}
                    />
                    <div className="absolute -top-1 h-3.5 w-px bg-ink-2" style={{ left: `${MIN_RATE * 100}%` }} />
                  </div>
                  <p className="mt-2 text-[12px] text-ink-3 tabular">
                    {r.presente} presenças · {r.falta} faltas · {r.justificada} justificadas · {r.total} aulas
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
