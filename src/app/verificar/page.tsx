import { VerifyForm } from "./verify-form";

export const metadata = { title: "Verificar recibo ou documento" };

export default function VerifyPage() {
  return (
    <>
      <p className="eyebrow mb-3">Recibos, declarações e certificados</p>
      <h1 className="font-display text-[36px] leading-[1.05] font-normal tracking-[-0.02em] sm:text-[44px]">
        Confirme que um recibo ou documento é <span className="italic text-rio">autêntico</span>.
      </h1>
      <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
        Cada recibo da Tesouraria e cada declaração ou certificado da Secretaria tem um código de verificação único. Escreva-o aqui para ver o
        que a universidade tem registado e compare com o papel.
      </p>
      <div className="card mt-8 p-5 sm:p-6">
        <VerifyForm autoFocus />
      </div>
      <ReceiptSketch />
    </>
  );
}

/** Where the code is on the printed receipt. */
function ReceiptSketch() {
  return (
    <div aria-hidden className="mt-8 rounded-xl border border-line bg-surface/60 p-5">
      <div className="flex items-start justify-between gap-4 border-b border-line pb-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="h-3 w-full max-w-36 rounded bg-line-strong" />
          <div className="h-2 w-full max-w-52 rounded bg-line" />
        </div>
        <div className="space-y-1.5 text-right">
          <div className="ml-auto h-2 w-10 rounded bg-line" />
          <p className="font-mono text-[12px] whitespace-nowrap text-ink-3">RC-2026/00042</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 py-4">
        {[28, 20, 32, 24].map((w, i) => (
          <div key={i} className="space-y-1.5">
            <div className="h-1.5 w-12 rounded bg-line" />
            <div className="h-2 max-w-full rounded bg-line-strong" style={{ width: `${w * 4}px` }} />
          </div>
        ))}
      </div>
      <div className="flex items-end justify-between gap-4 border-t border-line pt-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="h-1.5 w-full max-w-44 rounded bg-line" />
          <div className="h-1.5 w-full max-w-32 rounded bg-line" />
        </div>
        <div className="rounded-lg border border-rio/40 bg-rio-soft px-2.5 py-1.5 text-right">
          <p className="text-[10px] font-semibold tracking-wide whitespace-nowrap text-rio uppercase">Código de verificação</p>
          <p className="mt-0.5 font-mono text-[13px] tracking-wider whitespace-nowrap text-rio-deep">3F9A-0C1B-77DE-42B1</p>
        </div>
      </div>
    </div>
  );
}
