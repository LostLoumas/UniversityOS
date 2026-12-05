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
import { canTransition, DOCUMENT_STATUS_LABEL, listsGrades, FEE_STATE_LABEL, ISSUED_STATUSES, pastDue, type DocumentStatus, type FeeState } from "@/lib/documents";
import { ENROLLMENT_LABEL, formatDate, formatDateTime, formatKz, ordinalYear } from "@/lib/locale";
import { siteOrigin } from "@/lib/origin";

export const metadata = { title: "Pedido de documento · Área Académica" };

const TONE: Record<DocumentStatus, Tone> = {
  solicitado: "neutral",
  em_processamento: "warn",
  disponivel: "pass",
  levantado: "neutral",
  recusado: "fail",
  anulado: "fail",
};

const FEE_TONE: Record<FeeState, Tone> = { sem_custo: "neutral", por_pagar: "warn", pago: "pass", anulada: "neutral" };

const DONE: Record<string, string> = {
  iniciar: "Pedido em preparação.",
  emitir: "Documento emitido. O estudante foi avisado e já o vê no portal.",
  levantar: "Levantamento registado.",
  recusar: "Pedido recusado. O estudante foi avisado, com a sua explicação.",
  anular: "Documento anulado. O código de verificação já o mostra como anulado, e o estudante foi avisado.",
};

export default async function DocumentRequestPage({ params, searchParams }: PageProps<"/academico/documentos/[id]">) {
  const viewer = await requirePermission("documentos.emitir");
  const [{ id }, { feito }] = await Promise.all([params, searchParams]);
  const request = await getDocumentRequest(viewer, id).catch((e) => {
    if (e instanceof DocumentError) notFound();
    throw e;
  });
  const { doc, type, preview, student, steps, payment } = request;
  const issued = ISSUED_STATUSES.includes(doc.status) ? await getIssuedDocument(viewer, id) : null;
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
              <CardHeader title="Pedido" subtitle={type.hint} />
              <ol className="space-y-3 px-5 pb-5 text-[14px]">
                <Step at={doc.requestedAt} label="Pedido pelo estudante" note={doc.purpose ? `Para: ${doc.purpose}` : "Sem finalidade indicada."} />
                {steps.processed && <Step at={steps.processed.at} label="Em preparação" by={steps.processed.by} />}
                {steps.issued && <Step at={steps.issued.at} label="Emitido" by={steps.issued.by} />}
                {steps.collected && <Step at={steps.collected.at} label="Levantado pelo estudante" by={steps.collected.by} />}
                {steps.rejected && <Step at={steps.rejected.at} label="Recusado" by={steps.rejected.by} note={doc.rejectionReason} />}
                {steps.annulled && <Step at={steps.annulled.at} label="Anulado" by={steps.annulled.by} note={doc.annulmentReason} tone="fail" />}
              </ol>
              {(doc.status === "solicitado" || doc.status === "em_processamento") && pastDue(type.days, doc.requestedAt) && (
                <p className="mx-5 mb-5 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">
                  Passou o prazo indicativo de {type.days} dias úteis.
                </p>
              )}
            </Card>

            <Card>
              <CardHeader title="Emolumento" action={<Pill t={FEE_TONE[payment.fee]}>{FEE_STATE_LABEL[payment.fee]}</Pill>} />
              {payment.amountCents === null ? (
                <p className="px-5 pb-5 text-[14px] text-ink-2">
                  {doc.replacesId ? "Sem custo: substitui um documento anulado por erro da Secretaria." : "Este pedido não tem emolumento."}
                </p>
              ) : (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 pb-5 text-[14px] sm:grid-cols-4">
                  <Item label="Valor" value={<span className="tabular">{formatKz(payment.amountCents)}</span>} />
                  <Item label="Pago" value={<span className="tabular">{formatKz(payment.paidCents)}</span>} />
                  <Item label="Referência" value={<span className="font-mono">{payment.reference}</span>} />
                  <Item label="Prazo" value={payment.dueDate ? formatDate(payment.dueDate) : "—"} />
                </dl>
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
              {canTransition(doc.status, "emitir") && payment.fee === "por_pagar" && (
                <p className="rounded-xl bg-warn-soft px-4 py-3 text-[13px] text-warn">
                  <b>Aguarda o pagamento do emolumento</b> ({formatKz(payment.amountCents! - payment.paidCents)}, referência{" "}
                  <span className="font-mono">{payment.reference}</span>) na Tesouraria. Pode já preparar o documento; emite-o depois do pagamento.
                </p>
              )}
              {canTransition(doc.status, "emitir") && payment.fee !== "por_pagar" && (
                <ActionForm
                  action={act}
                  submitLabel="Emitir documento"
                  pendingLabel="A emitir…"
                  confirm="O documento fica com os dados de hoje e recebe um código de verificação. O estudante é avisado. Continuar?"
                >
                  <input type="hidden" name="action" value="emitir" />
                  <p className="text-[13px] text-ink-2">
                    Confira os dados do estudante. O documento fica com o que estiver registado agora
                    {listsGrades(type.model) && ", incluindo as pautas publicadas até hoje"}.
                  </p>
                  {preview && (
                    <div className="rounded-xl border border-line bg-sunken/60 px-4 py-3 text-[13px] leading-relaxed text-ink">
                      <p className="mb-1 text-[12px] font-semibold text-ink-3">O documento vai dizer</p>
                      {preview.split("\n\n").map((p, i) => (
                        <p key={i} className={i ? "mt-2" : undefined}>
                          {p}
                        </p>
                      ))}
                    </div>
                  )}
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
                    {payment.fee === "por_pagar" && payment.paidCents === 0 && (
                      <p className="text-[13px] text-ink-2">A cobrança do emolumento é anulada com o pedido.</p>
                    )}
                    {payment.paidCents > 0 && (
                      <p className="text-[13px] text-warn">
                        O estudante já pagou {formatKz(payment.paidCents)} de emolumento: é avisado para tratar disso na Tesouraria.
                      </p>
                    )}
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
              {doc.status === "anulado" && (
                <p className="text-[13px] text-ink-2">Documento anulado: quem verificar o código vê que deixou de ser válido. O estudante pode pedir um novo.</p>
              )}
              {canTransition(doc.status, "anular") && (
                <details className="rounded-xl border border-line px-4 py-3">
                  <summary className="cursor-pointer text-[14px] font-semibold text-fail">Anular o documento</summary>
                  <ActionForm
                    action={act}
                    submitLabel="Anular documento"
                    pendingLabel="A anular…"
                    variant="danger"
                    confirm="Anular este documento? Quem verificar o código passa a ver que foi anulado. Não se pode desfazer."
                    className="mt-3 grid gap-3"
                  >
                    <input type="hidden" name="action" value="anular" />
                    <p className="text-[13px] text-ink-2">
                      Para um documento emitido com dados errados ou por engano. O papel deixa de ser válido; recolha-o, se já foi levantado.
                    </p>
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-semibold text-ink-2">Motivo</span>
                      <textarea
                        name="note"
                        required
                        minLength={5}
                        maxLength={500}
                        rows={3}
                        className="field h-auto py-2"
                        placeholder="Ex.: emitido com o ano curricular errado"
                      />
                      <span className="mt-1 block text-[12px] text-ink-3">Fica no registo e é enviado ao estudante. Não aparece na verificação pública.</span>
                    </label>
                    <label className="flex items-start gap-2 text-[13px] text-ink-2">
                      <input type="checkbox" name="freeReplacement" defaultChecked className="mt-0.5 accent-[var(--color-rio)]" />
                      <span>O estudante pede o novo sem pagar outro emolumento (o erro foi da Secretaria).</span>
                    </label>
                  </ActionForm>
                </details>
              )}
            </div>
          </Card>
        </div>
      </div>

      {issued && (
        <section className="mt-8">
          <div className="no-print mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">{issued.annulled ? "Documento anulado" : "Documento emitido"}</h2>
            {!issued.annulled && (
              <PrintButton className="btn btn-quiet">
                <Printer className="size-4" /> Imprimir original
              </PrintButton>
            )}
          </div>
          <div className="print-focus">
            <IssuedDocument
              kind={issued.kind}
              title={issued.title}
              issuedAt={issued.issuedAt}
              verificationCode={issued.verificationCode}
              content={issued.content}
              verifyAt={await siteOrigin()}
              annulledAt={issued.annulled?.at}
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

function Step({ at, label, by, note, tone }: { at: Date; label: string; by?: string | null; note?: string | null; tone?: "fail" }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className={`mt-2 size-1.5 shrink-0 rounded-full ${tone === "fail" ? "bg-fail" : "bg-rio"}`} />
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
