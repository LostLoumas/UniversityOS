import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { listDocumentRequests, type DocumentQueue } from "@/lib/dal/documents";
import { Card, EmptyState, PageHeader, Pill, Segmented, type Tone } from "@/components/ui";
import { DOCUMENT_STATUS_LABEL, pastDue, type DocumentStatus } from "@/lib/documents";
import { formatDate } from "@/lib/locale";

export const metadata = { title: "Documentos · Área Académica" };

const TONE: Record<DocumentStatus, Tone> = {
  solicitado: "neutral",
  em_processamento: "warn",
  disponivel: "pass",
  levantado: "neutral",
  recusado: "fail",
  anulado: "fail",
};

const QUEUES: { key: DocumentQueue; label: string }[] = [
  { key: "abertos", label: "Por tratar" },
  { key: "prontos", label: "Prontos a levantar" },
  { key: "concluidos", label: "Concluídos" },
];

export default async function DocumentRequestsPage({ searchParams }: PageProps<"/academico/documentos">) {
  const viewer = await requirePermission("documentos.emitir");
  const { vista, q = "" } = await searchParams;
  const queue: DocumentQueue = vista === "prontos" || vista === "concluidos" ? vista : "abertos";
  const query = typeof q === "string" ? q : "";
  const { rows, more, counts } = await listDocumentRequests(viewer, queue, query);
  const href = (k: DocumentQueue) => `/academico/documentos?vista=${k}${query ? `&q=${encodeURIComponent(query)}` : ""}`;

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Pedidos de documentos"
        description="Declarações e certificados pedidos pelos estudantes, por ordem de chegada. Emitir fixa o conteúdo do documento e dá-lhe um código de verificação; o estudante é avisado."
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Segmented active={queue} items={QUEUES.map((x) => ({ key: x.key, label: `${x.label} (${counts[x.key]})`, href: href(x.key) }))} />
        <form role="search" aria-label="Procurar pedidos" className="mb-5 flex gap-2">
          <input type="hidden" name="vista" value={queue} />
          <input name="q" defaultValue={query} placeholder="Nome ou n.º de estudante" className="field h-9 w-60 text-[13px]" />
          <button className="btn btn-quiet h-9">Procurar</button>
        </form>
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title={query ? "Nenhum pedido encontrado" : queue === "abertos" ? "Nenhum pedido por tratar" : "Nada nesta lista"} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic min-w-[720px]">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Estudante</th>
                  <th>Documento</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const late = queue === "abertos" && pastDue(r.days, r.requestedAt);
                  return (
                    <tr key={r.id}>
                      <td className="text-[13px] whitespace-nowrap">
                        {formatDate(r.requestedAt)}
                        {late && <span className="block text-[12px] font-semibold text-warn">Fora do prazo indicativo</span>}
                      </td>
                      <td>
                        <Link href={`/academico/documentos/${r.id}`} className="font-medium text-ink hover:text-rio">
                          {r.studentName}
                        </Link>
                        <span className="block font-mono text-[12px] text-ink-3">
                          {r.studentNumber} <span className="font-sans">· {r.course}</span>
                        </span>
                      </td>
                      <td className="text-[14px]">
                        {r.title}
                        {r.purpose && <span className="block text-[12px] text-ink-3">{r.purpose}</span>}
                      </td>
                      <td>
                        <span className="flex flex-wrap gap-1.5">
                          <Pill t={TONE[r.status]}>{DOCUMENT_STATUS_LABEL[r.status]}</Pill>
                          {r.fee === "por_pagar" && (r.status === "solicitado" || r.status === "em_processamento") && <Pill t="warn">Por pagar</Pill>}
                          {r.fee === "pago" && (r.status === "solicitado" || r.status === "em_processamento") && <Pill t="pass">Pago</Pill>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {more && <p className="border-t border-line px-5 py-3 text-[13px] text-ink-3">A mostrar os primeiros 200. Procure por nome ou número.</p>}
      </Card>
    </>
  );
}
