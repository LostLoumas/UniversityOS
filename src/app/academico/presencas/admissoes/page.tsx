import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getExamAdmissions } from "@/lib/dal/exam-admissions";
import { grantExamAdmissionAction, revokeExamAdmissionAction } from "@/app/actions/attendance";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { formatRate } from "@/lib/attendance";
import { formatDateTime } from "@/lib/locale";

export const metadata = { title: "Admissões a exame · Área Académica" };

const DONE: Record<string, string> = {
  admitido: "Estudante admitido ao exame. Ele e o docente foram avisados; a pauta já o conta.",
  revogado: "Admissão revogada. Se continuar abaixo do mínimo, volta a ficar excluído do exame. Ele e o docente foram avisados.",
};

const SHEET_LABEL: Record<string, string> = {
  rascunho: "pauta em lançamento",
  devolvida: "pauta devolvida ao docente",
  submetida: "pauta submetida",
  validada: "pauta validada",
  publicada: "pauta publicada",
};

export default async function ExamAdmissionsPage({ searchParams }: PageProps<"/academico/presencas/admissoes">) {
  const viewer = await requirePermission("presencas.consultar", "presencas.gerir");
  const { feito } = await searchParams;
  const done = typeof feito === "string" ? DONE[feito] : undefined;
  const { mayDecide, policy, active, revoked, candidates } = await getExamAdmissions(viewer);

  return (
    <>
      <Link href="/academico/presencas" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Presenças
      </Link>
      <PageHeader
        eyebrow="Presenças"
        title="Admissões a exame"
        description={`Quem fica abaixo de ${policy.minPercent}% de presenças é excluído do exame da época normal. A Secretaria pode admiti-lo, caso a caso (doença com atestado, decisão da direcção), enquanto o docente ainda lança a pauta. O motivo fica no registo; o estudante e o docente são avisados.`}
      />
      {done && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {done}
        </p>
      )}

      {mayDecide && (
        <Card className="mb-4">
          <CardHeader title="Admitir ao exame" subtitle="Estudantes em risco ou abaixo do mínimo neste semestre, com a pauta ainda aberta." />
          {candidates.length === 0 ? (
            <EmptyState title="Ninguém para admitir">
              Não há estudantes em risco com a pauta da época normal ainda em lançamento. Uma pauta já submetida tem de ser devolvida ao docente primeiro.
            </EmptyState>
          ) : (
            <ActionForm
              action={grantExamAdmissionAction}
              submitLabel="Admitir ao exame"
              pendingLabel="A admitir…"
              confirm="Admitir este estudante ao exame apesar das faltas? O estudante e o docente serão avisados."
              className="grid gap-3 px-5 py-4"
            >
              <label className="block">
                <span className="mb-1 block text-[12px] font-semibold text-ink-2">Estudante e disciplina</span>
                <select name="candidate" required defaultValue="" className="field">
                  <option value="" disabled>
                    Escolha…
                  </option>
                  {candidates.map((c) => (
                    <option key={`${c.offeringId}:${c.studentId}`} value={`${c.offeringId}:${c.studentId}`}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[12px] font-semibold text-ink-2">Motivo (fica no registo; não é mostrado ao estudante nem ao docente)</span>
                <textarea
                  name="reason"
                  required
                  minLength={10}
                  maxLength={500}
                  rows={3}
                  className="field h-auto py-2"
                  placeholder="Ex.: internamento de 02/11 a 20/11/2026, atestado médico entregue na Secretaria."
                />
              </label>
            </ActionForm>
          )}
        </Card>
      )}

      <Card className="mb-4">
        <CardHeader title="Admitidos ao exame" subtitle="Contam para a pauta como qualquer outro estudante." />
        {active.length === 0 ? (
          <EmptyState title="Nenhuma admissão em vigor" />
        ) : (
          <ul className="divide-y divide-line" aria-label="Admitidos ao exame">
            {active.map((a) => (
              <li key={a.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {a.student} <span className="font-mono text-[12px] font-normal text-ink-3">{a.studentNumber}</span>
                    </p>
                    <p className="text-[13px] text-ink-2">
                      {a.discipline} · Turma {a.classCode}
                      {a.sheetStatus && <> · {SHEET_LABEL[a.sheetStatus] ?? a.sheetStatus}</>}
                    </p>
                  </div>
                  {a.rate !== null && <Pill t="rio">{formatRate(a.rate)} de presenças</Pill>}
                </div>
                <blockquote className="mt-2 border-l-2 border-line-strong pl-3 text-[14px] text-ink">“{a.reason}”</blockquote>
                <p className="mt-1 text-[12px] text-ink-3">
                  Admitido por {a.grantedBy} a {formatDateTime(a.grantedAt)}
                </p>
                {mayDecide &&
                  (a.mayRevoke ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[13px] font-semibold text-ink-2 hover:text-ink">Revogar admissão</summary>
                      <ActionForm
                        action={revokeExamAdmissionAction.bind(null, a.id)}
                        submitLabel="Revogar"
                        pendingLabel="A revogar…"
                        variant="danger"
                        confirm="Revogar a admissão? Se estiver abaixo do mínimo, o estudante volta a ficar excluído do exame."
                        className="mt-2 grid gap-3 rounded-xl bg-canvas px-4 py-3"
                      >
                        <label className="block">
                          <span className="mb-1 block text-[12px] font-semibold text-ink-2">Motivo (fica no registo)</span>
                          <input name="reason" required minLength={5} maxLength={500} className="field" placeholder="Ex.: atestado não confirmado pelo hospital" />
                        </label>
                      </ActionForm>
                    </details>
                  ) : (
                    <p className="mt-2 text-[12px] text-ink-3">
                      {a.sheetStatus === "submetida"
                        ? "Para revogar, devolva primeiro a pauta ao docente."
                        : "A pauta já foi validada: a admissão ficou decidida nela."}
                    </p>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {revoked.length > 0 && (
        <Card>
          <CardHeader title="Revogadas" subtitle="As últimas 30." />
          <ul className="divide-y divide-line" aria-label="Admissões revogadas">
            {revoked.map((a) => (
              <li key={a.id} className="px-5 py-3 text-[13px] text-ink-2">
                <p className="font-medium text-ink">
                  {a.student} <span className="font-mono text-[12px] font-normal text-ink-3">{a.studentNumber}</span> · {a.discipline}, turma {a.classCode}
                </p>
                <p>
                  Admitido por {a.grantedBy} a {formatDateTime(a.grantedAt)}: “{a.reason}”
                </p>
                <p>
                  Revogada por {a.revokedBy ?? "—"} a {a.revokedAt ? formatDateTime(a.revokedAt) : "—"}: “{a.revocationReason}”
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
