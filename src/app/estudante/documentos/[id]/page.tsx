import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getIssuedDocument } from "@/lib/dal/documents";
import { IssuedDocument } from "@/components/issued-document";
import { PrintButton } from "@/components/print-button";
import { siteOrigin } from "@/lib/origin";

export const metadata = { title: "Documento" };

export default async function IssuedDocumentPage({ params }: PageProps<"/estudante/documentos/[id]">) {
  const viewer = await requireRole("student");
  const { id } = await params;
  const doc = await getIssuedDocument(viewer, id);
  if (!doc) notFound();

  return (
    <>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/estudante/documentos" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" /> Documentos
        </Link>
        {!doc.annulled && (
          <PrintButton className="btn btn-primary">
            <Download className="size-4" /> Descarregar PDF
          </PrintButton>
        )}
      </div>
      <IssuedDocument
        kind={doc.kind}
        title={doc.title}
        issuedAt={doc.issuedAt}
        verificationCode={doc.verificationCode}
        content={doc.content}
        verifyAt={await siteOrigin()}
        annulledAt={doc.annulled?.at}
      />
    </>
  );
}
