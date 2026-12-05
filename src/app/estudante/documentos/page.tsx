import Link from "next/link";
import { Download, FileCheck, Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getFinance } from "@/lib/dal/student";
import { getMyDocuments, getRequestableDocuments } from "@/lib/dal/documents";
import { requestDocumentAction } from "@/app/actions/documents";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill, type Tone } from "@/components/ui";
import { DOCUMENT_STATUS_LABEL, OPEN_STATUSES, type DocumentStatus } from "@/lib/documents";
import { formatDate, formatKz } from "@/lib/locale";

export const metadata = { title: "Documentos" };

const TONE: Record<DocumentStatus, Tone> = {
  solicitado: "neutral",
  em_processamento: "warn",
  disponivel: "pass",
  levantado: "neutral",
  recusado: "fail",
  anulado: "fail",
};

export default async function DocumentosPage({ searchParams }: PageProps<"/estudante/documentos">) {
  const viewer = await requireRole("student");
  const [{ pedido }, docs, finance, kinds] = await Promise.all([searchParams, getMyDocuments(viewer), getFinance(viewer), getRequestableDocuments(viewer)]);
  const blocked = finance.overdueTotal > 0;
  const open = new Set(docs.filter((d) => OPEN_STATUSES.includes(d.status)).map((d) => d.kind));
  const available = kinds.filter((k) => !open.has(k.code));

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Documentos académicos"
        description="Peça declarações e certificados. Quando ficam prontos, vê e imprime a versão digital aqui e levanta o original na Secretaria."
      />
      {pedido === "1" && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          Pedido enviado. A Secretaria avisa-o quando estiver pronto.
        </p>
      )}
      {pedido === "pagar" && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          Pedido enviado. Pague o emolumento na Tesouraria, com a referência indicada no pedido: a Secretaria emite o documento depois do pagamento.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Disponíveis agora" />
            <Link
              href="/estudante/documentos/historico"
              className="mx-3 mb-3 flex items-center gap-4 rounded-xl border border-line px-4 py-3 transition-colors hover:border-rio/40 hover:bg-rio-soft/30"
            >
              <FileCheck className="size-6 text-rio" strokeWidth={1.6} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Histórico académico (não certificado)</span>
                <span className="block text-[12px] text-ink-3">Gerado a partir das pautas publicadas · actualizado automaticamente</span>
              </span>
              <Download className="size-4 text-ink-3" />
            </Link>
          </Card>

          <Card>
            <CardHeader title="Os meus pedidos" />
            {docs.length === 0 ? (
              <EmptyState title="Ainda não pediu nenhum documento" />
            ) : (
              <ul className="divide-y divide-line">
                {docs.map((d) => (
                  <li key={d.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{d.title}</p>
                        <p className="text-[12px] text-ink-3">
                          Pedido a {formatDate(d.requestedAt)}
                          {d.issuedAt && ` · pronto a ${formatDate(d.issuedAt)}`}
                          {d.collectedAt && ` · levantado a ${formatDate(d.collectedAt)}`}
                          {d.rejectedAt && ` · recusado a ${formatDate(d.rejectedAt)}`}
                          {d.annulledAt && ` · anulado a ${formatDate(d.annulledAt)}`}
                          {d.purpose && ` · ${d.purpose}`}
                        </p>
                      </div>
                      <Pill t={TONE[d.status]}>{DOCUMENT_STATUS_LABEL[d.status]}</Pill>
                    </div>
                    {OPEN_STATUSES.includes(d.status) && d.fee === "por_pagar" ? (
                      <div className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">
                        <p>
                          <b>Emolumento por pagar: {formatKz(d.feeCents! - d.feePaidCents)}</b> até {formatDate(d.feeDueDate!)}, referência{" "}
                          <span className="font-mono">{d.feeReference}</span>. A Secretaria emite o documento depois do pagamento.
                        </p>
                        <Link href="/estudante/propinas#como-pagar" className="mt-1 inline-block font-semibold underline underline-offset-2">
                          Como pagar
                        </Link>
                      </div>
                    ) : (
                      OPEN_STATUSES.includes(d.status) && (
                        <p className="mt-1 text-[12px] text-ink-3">Prazo indicativo: {d.days} dias úteis.</p>
                      )
                    )}
                    {d.fee === "pago" && <p className="mt-1 text-[12px] text-ink-3">Emolumento de {formatKz(d.feeCents!)} pago.</p>}
                    {d.replaces && <p className="mt-1 text-[12px] text-ink-3">Sem custo: substitui o documento anulado.</p>}
                    {d.status === "recusado" && d.rejectionReason && (
                      <p className="mt-2 rounded-lg bg-fail-soft px-3 py-2 text-[13px] text-fail">{d.rejectionReason}</p>
                    )}
                    {d.status === "anulado" && (
                      <p className="mt-2 rounded-lg bg-fail-soft px-3 py-2 text-[13px] text-fail">
                        {d.annulmentReason ? `${d.annulmentReason} ` : ""}Este documento deixou de ser válido. Pode pedir um novo.
                      </p>
                    )}
                    {(d.status === "disponivel" || d.status === "levantado") && d.hasCopy && (
                      <Link href={`/estudante/documentos/${d.id}`} className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-rio hover:text-rio-deep">
                        <Printer className="size-4" /> Ver e imprimir
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader title="Pedir documento" subtitle="A Secretaria prepara-o e avisa quando estiver pronto." />
          {blocked ? (
            <p className="mx-5 mb-5 rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">
              Regularize as propinas e pagamentos em atraso para pedir novos documentos.
            </p>
          ) : kinds.length === 0 ? (
            <p className="mx-5 mb-5 text-[13px] text-ink-2">A universidade não tem documentos para pedir no portal. Dirija-se à Secretaria.</p>
          ) : available.length === 0 ? (
            <p className="mx-5 mb-5 text-[13px] text-ink-2">Já tem um pedido em curso de cada documento. Aguarde que fiquem prontos.</p>
          ) : (
            <ActionForm action={requestDocumentAction} submitLabel="Enviar pedido" pendingLabel="A enviar…" className="grid gap-4 px-5 pb-5">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-[13px] font-semibold text-ink-2">Documento</legend>
                {available.map((k, i) => (
                  <label
                    key={k.code}
                    className="flex cursor-pointer gap-3 rounded-xl border border-line px-3 py-2.5 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/40"
                  >
                    <input type="radio" name="kind" value={k.code} defaultChecked={i === 0} required className="mt-1 accent-[var(--color-rio)]" />
                    <span>
                      <span className="block text-[14px] font-medium">{k.label}</span>
                      <span className="block text-[12px] text-ink-3">
                        {k.hint} Até {k.days} dias úteis
                        {k.feeCents > 0 ? ", depois de pago." : "."}
                      </span>
                      <span className="mt-1 block text-[12px] font-semibold text-ink-2">
                        {k.freeReplacement ? "Sem custo: substitui o documento anulado" : k.feeCents > 0 ? `Emolumento: ${formatKz(k.feeCents)}` : "Sem custo"}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="block">
                <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Para que efeito (opcional)</span>
                <input name="purpose" maxLength={200} className="field" placeholder="Ex.: candidatura a bolsa de estudo" />
                <span className="mt-1 block text-[12px] text-ink-3">Fica escrito no documento.</span>
              </label>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
