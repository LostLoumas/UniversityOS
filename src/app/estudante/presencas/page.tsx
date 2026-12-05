import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getMyAttendance } from "@/lib/dal/attendance";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { CountsLine, RateBar, RateFigure, StandingPill } from "@/components/attendance-parts";
import { allowanceText, formatRate } from "@/lib/attendance";
import { formatDate } from "@/lib/locale";

export const metadata = { title: "Presenças" };

export default async function PresencasPage() {
  const viewer = await requireRole("student");
  const data = await getMyAttendance(viewer);
  if (!data) return <EmptyState title="Perfil de estudante não encontrado" />;
  const { policy, rows, overall } = data;
  const atRisk = rows.filter((r) => r.summary.total > 0 && r.summary.standing !== "regular");

  return (
    <>
      <PageHeader
        eyebrow={data.semester ?? "Presenças"}
        title="Presenças"
        description={`Precisa de ${policy.minPercent}% de assiduidade em cada disciplina para ir a exame. Contam as aulas já submetidas pelo docente${
          policy.latesPerAbsence > 0 ? `; ${policy.latesPerAbsence} atrasos contam como uma falta` : ""
        }. Faltas justificadas não contam.`}
      />

      {atRisk.length > 0 && (
        <div role="alert" className="rise mb-4 rounded-[14px] border border-fail/20 bg-fail-soft px-4 py-3 text-[14px] text-fail">
          {atRisk.map((r) => (
            <p key={r.offeringId}>
              <b>{r.discipline}:</b> {formatRate(r.summary.rate)}
              {r.summary.standing === "limite"
                ? ` — abaixo do mínimo de ${policy.minPercent}%.${
                    r.admitted ? " A Secretaria admitiu-o ao exame mesmo assim." : " Se tem faltas por justificar, peça a justificação."
                  }`
                : ` — perto do mínimo de ${policy.minPercent}%.${r.admitted ? " Está admitido ao exame pela Secretaria." : ""}`}
              {!r.admitted && r.allowance && ` ${allowanceText(r.allowance, r.summary.standing)} Contas até ${formatDate(r.allowance.until)}.`}
            </p>
          ))}
        </div>
      )}

      <Card className="mb-4 flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-5">
        <div>
          <p className="eyebrow">Assiduidade global</p>
          <p className="mt-1 font-display text-[44px] leading-none tabular">{formatRate(overall.rate)}</p>
        </div>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-1 text-[14px] text-ink-2 sm:grid-cols-5">
          <Figure label="Aulas" value={overall.total} />
          <Figure label="Presenças" value={overall.presente} />
          <Figure label="Atrasos" value={overall.atraso} tone={overall.atraso ? "text-warn" : undefined} />
          <Figure label="Faltas" value={overall.falta} tone={overall.falta ? "text-fail" : undefined} />
          <Figure label="Justificadas" value={overall.justificada} />
        </dl>
        {data.pendingJustifications > 0 && (
          <p className="text-[13px] text-ink-2">
            {data.pendingJustifications === 1 ? "1 pedido de justificação em análise." : `${data.pendingJustifications} pedidos de justificação em análise.`}
          </p>
        )}
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Sem disciplinas neste semestre" />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.offeringId}>
                <Link href={`/estudante/presencas/${r.offeringId}`} className="block px-5 py-4 transition-colors hover:bg-canvas/60">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium">{r.discipline}</p>
                    <span className="flex items-center gap-2">
                      {r.summary.total > 0 && r.summary.standing !== "regular" && <StandingPill standing={r.summary.standing} />}
                      {r.admitted && <Pill t="rio">Admitido ao exame</Pill>}
                      <RateFigure rate={r.summary.rate} standing={r.summary.standing} className="text-[17px]" />
                      <ChevronRight className="size-4 text-ink-3" />
                    </span>
                  </div>
                  <div className="mt-3">
                    <RateBar rate={r.summary.rate} minPercent={policy.minPercent} warningPercent={policy.warningPercent} />
                  </div>
                  {r.summary.total === 0 ? (
                    <p className="mt-2 text-[12px] text-ink-3">Ainda sem aulas submetidas.</p>
                  ) : (
                    <CountsLine summary={r.summary} className="mt-2" />
                  )}
                  {r.allowance && (
                    <p className={`mt-1 text-[12px] ${r.allowance.left < 0 ? "text-fail" : r.allowance.left <= 1 ? "text-warn" : "text-ink-2"}`}>
                      {allowanceText(r.allowance, r.summary.standing)} Até {formatDate(r.allowance.until)}, {r.allowance.planned} aulas previstas.
                    </p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div>
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd className={`font-semibold tabular ${tone ?? "text-ink"}`}>{value}</dd>
    </div>
  );
}
