import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ArrowLeft, Clock, SearchX, ShieldCheck, ShieldX } from "lucide-react";
import { checkVerificationCode, type VerifiedDocument, type VerifiedReceipt } from "@/lib/dal/verification";
import { formatVerificationCode, normalizeVerificationCode } from "@/lib/finance";
import { formatDate, formatDateTime, formatKz } from "@/lib/locale";
import { clientIp } from "@/lib/request";
import { VerifyForm } from "../verify-form";

export const metadata: Metadata = {
  title: "Verificar recibo ou documento",
  // The code is in the address: keep it out of search engines and other sites' logs.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function VerifyResultPage({ params }: PageProps<"/verificar/[code]">) {
  return (
    <>
      <Link href="/verificar" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" /> Verificar outro código
      </Link>
      <div className="mt-5">
        <Suspense fallback={<div className="card h-80 motion-safe:animate-pulse" aria-label="A verificar…" />}>
          <Result params={params} />
        </Suspense>
      </div>
    </>
  );
}

async function Result({ params }: { params: Promise<{ code: string }> }) {
  // Per request, never prerendered: the answer depends on now (the rate limit) and on what was reversed since.
  await connection();
  const { code } = await params;
  const check = await checkVerificationCode(code, await clientIp());

  switch (check.result) {
    case "found":
      return <Found receipt={check.receipt} code={formatVerificationCode(normalizeVerificationCode(code)!)} />;
    case "document":
      return <FoundDocument document={check.document} code={formatVerificationCode(normalizeVerificationCode(code)!)} />;
    case "blocked":
      return (
        <Verdict tone="warn" icon={<Clock className="size-6" />} title="Demasiadas consultas">
          Foram procurados muitos códigos que não existem a partir desta ligação. Tente de novo dentro de{" "}
          {check.minutes === 1 ? "1 minuto" : `${check.minutes} minutos`}.
        </Verdict>
      );
    case "unknown":
      return (
        <Verdict tone="fail" icon={<SearchX className="size-6" />} title="Nenhum recibo ou documento com este código" retry={code}>
          Confira o código carácter a carácter (só tem algarismos e as letras A a F). Se estiver certo, o papel não foi emitido por esta
          universidade e não deve ser aceite. Em caso de dúvida, contacte a Tesouraria (recibos) ou a Secretaria (declarações e
          certificados).
        </Verdict>
      );
    case "invalid":
      return (
        <Verdict tone="fail" icon={<SearchX className="size-6" />} title="Isto não é um código de verificação" retry={code}>
          O código tem 16 algarismos e letras de A a F, em quatro grupos de quatro, como 3F9A-0C1B-77DE-42B1.
        </Verdict>
      );
  }
}

const TONE = {
  pass: "bg-pass-soft text-pass",
  fail: "bg-fail-soft text-fail",
  warn: "bg-warn-soft text-warn",
} as const;

function Verdict({
  tone,
  icon,
  title,
  children,
  retry,
}: {
  tone: keyof typeof TONE;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  retry?: string;
}) {
  return (
    <section className="card rise overflow-hidden">
      <div className={`flex items-start gap-3 px-5 py-5 sm:px-6 ${TONE[tone]}`}>
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div>
          <h1 className="font-display text-[26px] leading-tight font-medium">{title}</h1>
          {children && <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{children}</p>}
        </div>
      </div>
      {retry !== undefined && (
        <div className="border-t border-line px-5 py-5 sm:px-6">
          <VerifyForm defaultCode={retry} />
        </div>
      )}
    </section>
  );
}

function Found({ receipt: r, code }: { receipt: VerifiedReceipt; code: string }) {
  return (
    <section className="card rise overflow-hidden">
      {r.valid ? (
        <div className={`flex items-start gap-3 px-5 py-5 sm:px-6 ${TONE.pass}`}>
          <ShieldCheck className="mt-0.5 size-6 shrink-0" />
          <div>
            <h1 className="font-display text-[26px] leading-tight font-medium">Recibo válido</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
              Emitido pela Tesouraria e não anulado. Compare cada linha com o papel: se alguma for diferente, o recibo foi alterado.
            </p>
          </div>
        </div>
      ) : (
        <div className={`flex items-start gap-3 px-5 py-5 sm:px-6 ${TONE.fail}`}>
          <ShieldX className="mt-0.5 size-6 shrink-0" />
          <div>
            <h1 className="font-display text-[26px] leading-tight font-medium">Recibo anulado</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
              Este pagamento foi anulado em {formatDate(r.reversedAt!)}. O recibo não comprova pagamento nenhum.
            </p>
          </div>
        </div>
      )}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 px-5 py-6 text-[14px] sm:grid-cols-2 sm:px-6">
        <Fact label="Emitido por" value={r.institution} note={r.nif ? `NIF ${r.nif}` : undefined} />
        <Fact label="Recibo" value={<span className="font-mono">{r.receiptNumber}</span>} />
        <Fact label="Data do pagamento" value={formatDateTime(r.paidAt)} />
        <Fact label="Titular" value={r.holder} note="Nome próprio e iniciais" />
        <Fact label="Descrição" value={r.description} />
        <Fact label="Código de verificação" value={<span className="font-mono tracking-wider">{code}</span>} />
      </dl>

      <div className="flex items-baseline justify-between border-t border-line px-5 py-5 sm:px-6">
        <span className="text-[14px] font-semibold text-ink-2">Valor pago</span>
        <span className={`font-display text-[30px] tabular ${r.valid ? "" : "text-ink-3 line-through"}`}>{formatKz(r.amountCents)}</span>
      </div>
    </section>
  );
}

function FoundDocument({ document: d, code }: { document: VerifiedDocument; code: string }) {
  return (
    <section className="card rise overflow-hidden">
      {d.valid ? (
        <div className={`flex items-start gap-3 px-5 py-5 sm:px-6 ${TONE.pass}`}>
          <ShieldCheck className="mt-0.5 size-6 shrink-0" />
          <div>
            <h1 className="font-display text-[26px] leading-tight font-medium">Documento autêntico</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
              Emitido pela Secretaria Académica e não anulado. Compare cada linha com o papel: se alguma for diferente, o documento foi alterado.
            </p>
          </div>
        </div>
      ) : (
        <div className={`flex items-start gap-3 px-5 py-5 sm:px-6 ${TONE.fail}`}>
          <ShieldX className="mt-0.5 size-6 shrink-0" />
          <div>
            <h1 className="font-display text-[26px] leading-tight font-medium">Documento anulado</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
              A Secretaria Académica anulou este documento{d.annulledAt ? ` em ${formatDate(d.annulledAt)}` : ""}. Não deve ser aceite: peça
              ao titular um documento novo.
            </p>
          </div>
        </div>
      )}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 px-5 py-6 text-[14px] sm:grid-cols-2 sm:px-6">
        <Fact label="Emitido por" value={d.institution} note={d.nif ? `NIF ${d.nif}` : undefined} />
        <Fact label="Documento" value={d.title} />
        <Fact label="Data de emissão" value={formatDate(d.issuedAt)} />
        <Fact label="Titular" value={d.holder} note="Nome próprio e iniciais" />
        <Fact label="Código de verificação" value={<span className="font-mono tracking-wider">{code}</span>} />
      </dl>
    </section>
  );
}

function Fact({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">
        {value}
        {note && <span className="block text-[12px] text-ink-3">{note}</span>}
      </dd>
    </div>
  );
}
