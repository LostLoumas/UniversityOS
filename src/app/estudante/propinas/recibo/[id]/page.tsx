import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getReceipt } from "@/lib/dal/student";
import { PrintButton } from "@/components/print-button";
import { ReceiptDocument } from "@/components/receipt";
import { siteOrigin } from "@/lib/origin";

export const metadata = { title: "Recibo" };

export default async function ReciboPage({ params }: PageProps<"/estudante/propinas/recibo/[id]">) {
  const viewer = await requireRole("student");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await getReceipt(viewer, id);
  if (!r) notFound();
  const { payment, invoice, institution, profile } = r;

  return (
    <>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link
          href="/estudante/propinas?vista=historico"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
        >
          <ArrowLeft className="size-4" /> Pagamentos
        </Link>
        <PrintButton className="btn btn-primary">
          <Download className="size-4" /> Descarregar PDF
        </PrintButton>
      </div>

      <ReceiptDocument
        payment={payment}
        invoice={invoice}
        institution={institution}
        student={{
          fullName: profile.user.fullName,
          studentNumber: profile.studentNumber,
          course: profile.course,
          biNumber: profile.user.biNumber,
        }}
        verifyAt={await siteOrigin()}
      />
    </>
  );
}
