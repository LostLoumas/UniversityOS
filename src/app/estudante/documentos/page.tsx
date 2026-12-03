import Link from "next/link";
import { Download, FileCheck } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getDocuments, getFinance } from "@/lib/dal/student";
import { requestDocumentAction } from "@/app/actions/student";
import { Card, CardHeader, PageHeader, Pill, type Tone } from "@/components/ui";
import { formatDate } from "@/lib/locale";

export const metadata = { title: "Documentos" };

const STATUS: Record<string, [string, Tone]> = {
  solicitado: ["Pedido recebido", "neutral"],
  em_processamento: ["Em preparação", "warn"],
  disponivel: ["Disponível", "pass"],
};

const REQUESTABLE = [
  ["declaracao_matricula", "Declaração de matrícula"],
  ["declaracao_frequencia", "Declaração de frequência"],
  ["certificado_notas", "Certificado de notas"],
] as const;

export default async function DocumentosPage() {
  const viewer = await requireRole("student");
  const [docs, finance] = await Promise.all([getDocuments(viewer), getFinance(viewer)]);
  const blocked = finance.overdueTotal > 0;

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Documentos académicos"
        description="Consulte, descarregue e peça documentos oficiais."
      />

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
                <span className="block text-[12px] text-ink-3">
                  Gerado a partir das pautas publicadas · actualizado automaticamente
                </span>
              </span>
              <Download className="size-4 text-ink-3" />
            </Link>
          </Card>

          <Card>
            <CardHeader title="Os meus pedidos" />
            <ul className="divide-y divide-line">
              {docs.map((d) => {
                const [label, t] = STATUS[d.status];
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{d.title}</p>
                      <p className="text-[12px] text-ink-3">
                        Pedido a {formatDate(d.requestedAt)}
                        {d.issuedAt ? ` · emitido a ${formatDate(d.issuedAt)}` : ""}
                      </p>
                    </div>
                    <Pill t={t}>{label}</Pill>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader
            title="Pedir documento"
            subtitle="A secretaria prepara o documento e avisa quando estiver pronto."
          />
          {blocked ? (
            <p className="mx-5 mb-5 rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">
              Regularize as propinas em atraso para pedir novos documentos.
            </p>
          ) : (
            <div className="grid gap-2 px-5 pb-5">
              {REQUESTABLE.map(([kind, label]) => (
                <form key={kind} action={requestDocumentAction}>
                  <input type="hidden" name="kind" value={kind} />
                  <button className="btn btn-quiet w-full justify-between">
                    {label} <span className="text-rio">Pedir</span>
                  </button>
                </form>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
