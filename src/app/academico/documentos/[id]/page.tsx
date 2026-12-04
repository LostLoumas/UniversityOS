import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { DocumentError, getDocumentRequest, getIssuedDocument } from "@/lib/dal/documents";
import { actOnDocumentAction } from "@/app/actions/documents";
import { ActionForm } from "@/components/action-form";
import { IssuedDocument } from "@/components/issued-document";
import { PrintButton } from "@/components/print-button";
import { Card, CardHeader, PageHeader, Pill, type Tone } from "@/components/ui";
import { canTransition, DOCUMENT_KINDS, DOCUMENT_STATUS_LABEL, pastDue, type DocumentStatus } from "@/lib/documents";
import { ENROLLMENT_LABEL, formatDate, formatDateTime, ordinalYear } from "@/lib/locale";
import { siteOrigin } from "@/lib/origin";

export const metadata = { title: "Pedido de documento · Área Académica" };

const TONE: Record<DocumentStatus, Tone> = {
  solicitado: "neutral",
  em_processamento: "warn",
  disponivel: "pass",
  levantado: "neutral",
  recusado: "fail",
};

const DONE: Record<string, string> = {
  iniciar: "Pedido em preparação.",
  emitir: "Documento emitido. O estudante foi avisado e já o vê no portal.",
  levantar: "Levantamento registado.",
  recusar: "Pedido recusado. O estudante foi avisado, com a sua explicação.",
};

export default async function DocumentRequestPage({ params, searchParams }: PageProps<"/academico/documentos/[id]">) {
  const viewer = await requirePermission("documentos.emitir");
  const [{ id }, { feito }] = await Promise.all([params, searchParams]);
  const request = await getDocumentRequest(viewer, id).catch((e) => {
    if (e instanceof DocumentError) notFound();
    throw e;
  });
  const { doc, student, steps } = request;
  const issued = doc.status === "disponivel" || doc.status === "levantado" ? await getIssuedDocument(viewer, id) : null;
  const act = actOnDocumentAction.bind(null, doc.id, doc.status);

  return (
    <>
      <Link href="/academico/documentos" className="no-print mb-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Pedidos de documentos
      </Link>
      <div className="no-print">
        <PageHeader
          eyebrow={`Pedido a ${formatDate(doc.requestedAt)}`}
          title={doc.title}
          description={`${student.fullName} · ${student.studentNumber}`}
          actions={<Pill t={TONE[doc.status]}>{DOCUMENT_STATUS_LABEL[doc.status]}</Pill>}
        />
        {typeof feito === "string" && DONE[feito] && (
          <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
            {DONE[feito]}
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <div className="space-y-4">
            <Card>
              <CardHeader title="Estudante" />
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 pb-5 text-[14px] sm:grid-cols-3">
                <Item label="Nome" value={student.fullName} />
                <Item label="N.º de estudante" value={<span className="font-mono">{student.studentNumber}</span>} />
                <Item label="Curso" value={student.course} />
                <Item label="Ano" value={ordinalYear(student.yearOfStudy)} />
                <Item label="Turma" value={student.classCode ?? "—"} />
                <Item
                  label="Situação"
                  value={
                    student.status === "matriculado" || student.status === "inscrito" ? (
                      ENROLLMENT_LABEL[student.status]
                    ) : (
                      <span className="font-semibold text-warn">{ENROLLMENT_LABEL[student.status]}</span>
                    )
                  }
                />
              </dl>
            </Card>

            <Card>
              <CardHeader title="Pedido" subtitle={DOCUMENT_KINDS[doc.kind].hint} />
              <ol className="space-y-3 px-5 pb-5 text-[14px]">
                <Step at={doc.requestedAt} label="Pedido pelo estudante" note={doc.purpose ? `Para: ${doc.purpose}` : "Sem finalidade indicada."} />
                {steps.processed && <Step at={steps.processed.at} label="Em preparação" by={steps.processed.by} />}
                {steps.issued && <Step at={steps.issued.at} label="Emitido" by={steps.issued.by} />}
                {steps.collected && <Step at={steps.collected.at} label="Levantado pelo estudante" by={steps.collected.by} />}
                {steps.rejected && <Step at={steps.rejected.at} label="Recusado" by={steps.rejected.by} note={doc.rejectionReason} />}
              </ol>
              {(doc.status === "solicitado" || doc.status === "em_processamento") && pastDue(doc.kind, doc.requestedAt) && (
                <p className="mx-5 mb-5 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">
                  Passou o prazo indicativo de {DOCUMENT_KINDS[doc.kind].days} dias úteis.
                </p>
              )}
            </Card>
          </div>

          <Card className="self-start">
            <CardHeader title="O que fazer" />
            <div className="grid gap-4 px-5 pb-5">
              {canTransition(doc.status, "iniciar") && (
                <ActionForm action={act} submitLabel="Começar a preparar" pendingLabel="A registar…" variant="quiet">
                  <input type="hidden" name="action" value="iniciar" />
                  <p className="text-[13px] text-ink-2">Diz aos colegas que este pedido já está a ser tratado.</p>
                </ActionForm>
              )}
              {canTransition(doc.status, "emitir") && (
                <ActionForm
                  action={act}
                  submitLabel="Emitir documento"
                  pendingLabel="A emitir…"
                  confirm="O documento fica com os dados de hoje e recebe um código de verificação. O estudante é avisado. Continuar?"
                >
                  <input type="hidden" name="action" value="emitir" />
                  <p className="text-[13px] text-ink-2">
                    Confira os dados do estudante. O documento fica com o que estiver registado agora
                    {doc.kind === "certificado_notas" && ", incluindo as pautas publicadas até hoje"}.
                  </p>
                </ActionForm>
              )}
              {canTransition(doc.status, "levantar") && (
                <ActionForm action={act} submitLabel="Registar levantamento" pendingLabel="A registar…">
                  <input type="hidden" name="action" value="levantar" />
                  <p className="text-[13px] text-ink-2">Entregue o original assinado e com selo, depois de conferir o BI do estudante.</p>
                </ActionForm>
              )}
              {canTransition(doc.status, "recusar") && (
                <details className="rounded-xl border border-line px-4 py-3">
                  <summary className="cursor-pointer text-[14px] font-semibold text-fail">Recusar o pedido</summary>
                  <ActionForm action={act} submitLabel="Recusar" pendingLabel="A registar…" variant="danger" className="mt-3 grid gap-3">
                    <input type="hidden" name="action" value="recusar" />
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-semibold text-ink-2">Explicação para o estudante</span>
                      <textarea
                        name="note"
                        required
                        minLength={5}
                        maxLength={500}
                        rows={3}
                        className="field h-auto py-2"
                        placeholder="Ex.: a matrícula deste ano ainda não foi confirmada"
                      />
                    </label>
                  </ActionForm>
                </details>
              )}
              {doc.status === "levantado" && <p className="text-[13px] text-ink-2">Pedido concluído.</p>}
              {doc.status === "recusado" && <p className="text-[13px] text-ink-2">Pedido recusado. O estudante pode fazer um novo pedido.</p>}
            </div>
          </Card>
        </div>
      </div>

      {issued && (
        <section className="mt-8">
          <div className="no-print mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Documento emitido</h2>
            <PrintButton className="btn btn-quiet">
              <Printer className="size-4" /> Imprimir original
            </PrintButton>
          </div>
          <div className="print-focus">
            <IssuedDocument
              kind={issued.kind}
              issuedAt={issued.issuedAt}
              verificationCode={issued.verificationCode}
              content={issued.content}
              verifyAt={await siteOrigin()}
            />
          </div>
        </section>
      )}
    </>
  );
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">{value}</dd>
    </div>
  );
}

function Step({ at, label, by, note }: { at: Date; label: string; by?: string | null; note?: string | null }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-rio" />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-[12px] text-ink-3">
          {formatDateTime(at)}
          {by && <> · {by}</>}
        </span>
        {note && <span className="mt-0.5 block text-[13px] text-ink-2">{note}</span>}
      </span>
    </li>
  );
}
