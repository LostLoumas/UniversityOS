import { Suspense } from "react";
import { connection } from "next/server";
import { DemoLogin, LoginForm } from "./login-form";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/db/seed";
import { demoMode } from "@/lib/config";

export const metadata = { title: "Entrar" };

/** Demo accounts, decided per request so a build never bakes them into a production page. */
async function DemoAccounts() {
  await connection();
  if (!demoMode()) return null;
  return <DemoLogin demo={DEMO_ACCOUNTS.map((a) => ({ ...a, password: DEMO_PASSWORD }))} />;
}

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(480px,560px)]">
      <section className="relative hidden overflow-hidden bg-surface lg:flex lg:flex-col lg:justify-between lg:border-r lg:border-line lg:p-14">
        <p className="font-display text-[22px] font-medium tracking-tight">UniversityOS</p>
        <div className="max-w-lg">
          <p className="eyebrow mb-4">Portal académico</p>
          <h1 className="font-display text-[52px] leading-[1.02] font-normal tracking-[-0.02em]">
            As suas notas, horários e propinas, <span className="italic text-rio">num só lugar.</span>
          </h1>
          <LoginRuler />
        </div>
        <p className="text-[13px] text-ink-3">Ano lectivo 2026/2027 · Hora de Luanda</p>
      </section>

      <section className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="font-display text-[22px] font-medium tracking-tight lg:hidden">UniversityOS</p>
          <h2 className="mt-8 font-display text-[32px] leading-tight font-medium lg:mt-0">Entrar</h2>
          <p className="mt-1 text-[15px] text-ink-2">Use o seu email institucional.</p>
          <LoginForm />
          <Suspense fallback={null}>
            <DemoAccounts />
          </Suspense>
        </div>
      </section>
    </div>
  );
}

/** A quiet reading of the grade ruler as the login illustration. */
function LoginRuler() {
  const marks = Array.from({ length: 21 }, (_, i) => i);
  return (
    <div className="mt-12" aria-hidden>
      <div className="flex items-end justify-between">
        {marks.map((m) => (
          <div key={m} className="flex flex-col items-center gap-2">
            <div
              className={`w-px ${m === 10 ? "h-10 bg-ink" : m % 5 === 0 ? "h-6 bg-ink-3" : "h-3 bg-line-strong"}`}
            />
            {m % 5 === 0 && <span className="font-mono text-[11px] text-ink-3">{m}</span>}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[13px] text-ink-3">Escala de 0 a 20 valores · aprovação a partir de 10</p>
    </div>
  );
}
