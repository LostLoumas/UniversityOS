import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listJustifications } from "@/lib/dal/attendance";
import { reviewJustificationAction } from "@/app/actions/attendance";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, PageHeader, Pill, Segmented } from "@/components/ui";
import { MarkPill } from "@/components/attendance-parts";
import { JustificationFiles } from "@/components/justification-files";
import { weekdayName } from "@/components/attendance-tables";
import { hhmm, JUSTIFICATION_LABEL } from "@/lib/attendance";
import { formatDate, formatDateTime } from "@/lib/locale";
import { can } from "@/lib/permissions";

export const metadata = { title: "Justificações de faltas · Área Académica" };

export default async function JustificationsPage({ searchParams }: PageProps<"/academico/presencas/justificacoes">) {
  const viewer = await requirePermission("presencas.consultar", "presencas.gerir");
  const { vista, decidido } = await searchParams;
  const view = vista === "decididos" ? "decididos" : "pendente";
  const items = await listJustifications(viewer, view);
  const mayDecide = can(viewer, "presencas.gerir");

  return (
    <>
      <Link href="/academico/presencas" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Presenças
      </Link>
      <PageHeader
        eyebrow="Presenças"
        title="Justificações de faltas"
        description="Pedidos dos estudantes, com os documentos que juntaram. Aceitar torna a falta justificada (deixa de contar); recusar exige uma explicação. O estudante é avisado em ambos os casos. Abrir um documento fica no registo de actividade."
      />
      {(decidido === "aceite" || decidido === "recusada") && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {decidido === "aceite"
            ? "Justificação aceite: a falta passou a justificada. O estudante foi avisado."
            : "Pedido recusado. O estudante foi avisado, com a sua explicação."}
        </p>
      )}
      <Segmented
        active={view}
        items={[
          { key: "pendente", label: "Por decidir", href: "/academico/presencas/justificacoes" },
          { key: "decididos", label: "Decididos", href: "/academico/presencas/justificacoes?vista=decididos" },
        ]}
      />
      <Card>
        {items.length === 0 ? (
          <EmptyState title={view === "pendente" ? "Nenhum pedido por decidir" : "Ainda sem decisões"} />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((j) => (
              <li key={j.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {j.studentName} <span className="font-mono text-[12px] font-normal text-ink-3">{j.studentNumber}</span>
                    </p>
                    <p className="text-[13px] text-ink-2">
                      {j.discipline} · Turma {j.classCode} ·{" "}
                      <Link href={`/academico/presencas/aulas/${j.sessionId}`} className="text-rio hover:text-rio-deep">
                        {weekdayName(j.sessionDate)}, {formatDate(j.sessionDate)} às {hhmm(j.startsAt)}
                      </Link>
                    </p>
                  </div>
                  <span className="flex items-center gap-2">
                    {view === "decididos" && (
                      <Pill t={j.status === "aceite" ? "pass" : "fail"}>{JUSTIFICATION_LABEL[j.status]}</Pill>
                    )}
                    <MarkPill status={j.markNow} />
                  </span>
                </div>
                <blockquote className="mt-2 border-l-2 border-line-strong pl-3 text-[14px] text-ink">“{j.reason}”</blockquote>
                {j.files.length > 0 ? (
                  <>
                    <JustificationFiles files={j.files} open={mayDecide} label={`Documentos de ${j.studentName}`} />
                    {!mayDecide && <p className="mt-1 text-[12px] text-ink-3">Os documentos abrem-se só para quem decide as justificações.</p>}
                  </>
                ) : (
                  <p className="mt-2 text-[12px] text-ink-3">Sem documento no portal.</p>
                )}
                <p className="mt-1 text-[12px] text-ink-3">Pedido a {formatDateTime(j.requestedAt)}</p>
                {view === "decididos" && (
                  <p className="mt-1 text-[13px] text-ink-2">
                    {j.status === "aceite" ? "Aceite" : "Recusado"}
                    {j.reviewerName && <> por {j.reviewerName}</>}
                    {j.reviewedAt && <> a {formatDateTime(j.reviewedAt)}</>}
                    {j.reviewNote && <>: {j.reviewNote}</>}
                  </p>
                )}
                {view === "pendente" && mayDecide && (
                  <ActionForm
                    action={reviewJustificationAction.bind(null, j.id)}
                    submitLabel="Registar decisão"
                    pendingLabel="A registar…"
                    className="mt-3 grid gap-3 rounded-xl bg-canvas px-4 py-3"
                  >
                    <fieldset className="flex flex-wrap gap-4 text-[14px]">
                      <legend className="sr-only">Decisão</legend>
                      <label className="inline-flex items-center gap-2">
                        <input type="radio" name="decision" value="aceite" required className="accent-[var(--color-rio)]" /> Aceitar
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input type="radio" name="decision" value="recusada" className="accent-[var(--color-rio)]" /> Recusar
                      </label>
                    </fieldset>
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-semibold text-ink-2">Observação para o estudante (obrigatória se recusar)</span>
                      <input name="note" maxLength={500} className="field" placeholder="Ex.: atestado entregue e conferido" />
                    </label>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
