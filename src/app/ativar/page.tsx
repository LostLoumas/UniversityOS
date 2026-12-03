import { ActivateForm } from "./activate-form";

export const metadata = { title: "Activar conta" };

export default function ActivatePage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(480px,560px)]">
      <section className="hidden bg-surface lg:flex lg:flex-col lg:justify-between lg:border-r lg:border-line lg:p-14">
        <p className="font-display text-[22px] font-medium tracking-tight">UniversityOS</p>
        <div className="max-w-md">
          <p className="eyebrow mb-4">Primeiro acesso</p>
          <h1 className="font-display text-[44px] leading-[1.05] font-normal tracking-[-0.02em]">
            Tenha à mão o <span className="italic text-rio">comprovativo</span> que recebeu na secretaria.
          </h1>
          <StubSketch />
        </div>
        <p className="text-[13px] text-ink-3">O código vale 72 horas e só pode ser usado uma vez.</p>
      </section>

      <section className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="font-display text-[22px] font-medium tracking-tight lg:hidden">UniversityOS</p>
          <h2 className="mt-8 font-display text-[32px] leading-tight font-medium lg:mt-0">Activar conta</h2>
          <p className="mt-1 text-[15px] text-ink-2">Confirme quem é e escolha a sua palavra-passe.</p>
          <ActivateForm />
        </div>
      </section>
    </div>
  );
}

/** Where to find each item on the printed slip. */
function StubSketch() {
  return (
    <div aria-hidden className="mt-10 rounded-xl border border-line bg-canvas/50">
      <div className="flex items-start justify-between px-5 pt-4 pb-3">
        <div className="space-y-1.5">
          <div className="h-2 w-28 rounded bg-line-strong" />
          <div className="h-3 w-40 rounded bg-line-strong" />
        </div>
        <div className="text-right">
          <p className="text-[10px] font-semibold tracking-wide text-ink-3 uppercase">N.º de estudante</p>
          <p className="font-mono text-[15px] font-semibold text-rio">2026 0001</p>
        </div>
      </div>
      <div className="border-t-2 border-dashed border-line-strong px-5 pt-3 pb-4">
        <p className="text-[10px] font-semibold tracking-wide text-ink-3 uppercase">Código de activação</p>
        <p className="mt-1.5 flex items-center gap-1 font-mono">
          {"XXXX–XXXX".split("").map((c, i) =>
            c === "–" ? (
              <span key={i} className="px-0.5 text-ink-3">
                –
              </span>
            ) : (
              <span key={i} className="grid h-8 w-6 place-items-center rounded border border-rio/40 bg-surface text-[14px] text-rio">
                {c}
              </span>
            ),
          )}
        </p>
      </div>
    </div>
  );
}
