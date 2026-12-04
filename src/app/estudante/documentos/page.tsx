import Link from "next/link";
import { Download, FileCheck, Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getFinance } from "@/lib/dal/student";
import { getMyDocuments } from "@/lib/dal/documents";
import { requestDocumentAction } from "@/app/actions/documents";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, EmptyState, PageHeader, Pill, type Tone } from "@/components/ui";
import { DOCUMENT_KINDS, DOCUMENT_STATUS_LABEL, OPEN_STATUSES, REQUESTABLE_KINDS, type DocumentStatus } from "@/lib/documents";
import { formatDate } from "@/lib/locale";

export const metadata = { title: "Documentos" };

const TONE: Record<DocumentStatus, Tone> = {
  solicitado: "neutral",
  em_processamento: "warn",
  disponivel: "pass",
  levantado: "neutral",
  recusado: "fail",
};

export default async function DocumentosPage({ searchParams }: PageProps<"/estudante/documentos">) {
  const viewer = await requireRole("student");
  const [{ pedido }, docs, finance] = await Promise.all([searchParams, getMyDocuments(viewer), getFinance(viewer)]);
  const blocked = finance.overdueTotal > 0;
  const open = new Set(docs.filter((d) => OPEN_STATUSES.includes(d.status)).map((d) => d.kind));
  const available = REQUESTABLE_KINDS.filter((k) => !open.has(k));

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
                          {d.purpose && ` · ${d.purpose}`}
                        </p>
                      </div>
                      <Pill t={TONE[d.status]}>{DOCUMENT_STATUS_LABEL[d.status]}</Pill>
                    </div>
                    {OPEN_STATUSES.includes(d.status) && (
                      <p className="mt-1 text-[12px] text-ink-3">Prazo indicativo: {DOCUMENT_KINDS[d.kind].days} dias úteis.</p>
                    )}
                    {d.status === "recusado" && d.rejectionReason && (
                      <p className="mt-2 rounded-lg bg-fail-soft px-3 py-2 text-[13px] text-fail">{d.rejectionReason}</p>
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
              Regularize as propinas em atraso para pedir novos documentos.
            </p>
          ) : available.length === 0 ? (
            <p className="mx-5 mb-5 text-[13px] text-ink-2">Já tem um pedido em curso de cada documento. Aguarde que fiquem prontos.</p>
          ) : (
            <ActionForm action={requestDocumentAction} submitLabel="Enviar pedido" pendingLabel="A enviar…" className="grid gap-4 px-5 pb-5">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-[13px] font-semibold text-ink-2">Documento</legend>
                {available.map((k, i) => (
                  <label
                    key={k}
                    className="flex cursor-pointer gap-3 rounded-xl border border-line px-3 py-2.5 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/40"
                  >
                    <input type="radio" name="kind" value={k} defaultChecked={i === 0} required className="mt-1 accent-[var(--color-rio)]" />
                    <span>
                      <span className="block text-[14px] font-medium">{DOCUMENT_KINDS[k].label}</span>
                      <span className="block text-[12px] text-ink-3">
                        {DOCUMENT_KINDS[k].hint} Até {DOCUMENT_KINDS[k].days} dias úteis.
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="block">
                <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Para que efeito (opcional)</span>
                <input name="purpose" maxLength={200} className="field" placeholder="Ex.: candidatura a bolsa de estudo" />
                <span className="mt-1 block text-[12px] text-ink-3">Fica escrito na declaração.</span>
              </label>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
