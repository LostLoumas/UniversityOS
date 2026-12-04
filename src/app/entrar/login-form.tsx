"use client";

import Link from "next/link";
import { useActionState } from "react";
import { loginAction, type LoginState } from "@/app/actions/auth";

export type DemoAccount = { email: string; label: string; name: string; password: string };

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});

  return (
    <form action={action} className="mt-8 space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Email institucional</span>
        <input
          name="email"
          type="email"
          autoComplete="username"
          defaultValue={state.email}
          required
          className="field"
          placeholder="nome@universidade.ao"
        />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Palavra-passe</span>
        <input name="password" type="password" autoComplete="current-password" required className="field" />
      </label>
      {state.error && (
        <p role="alert" className="rounded-xl bg-fail-soft px-3 py-2 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "A entrar…" : "Entrar"}
      </button>
      <p className="text-center text-[14px] text-ink-2">
        Primeiro acesso?{" "}
        <Link href="/ativar" className="font-semibold text-rio hover:text-rio-deep">
          Activar conta com o código da secretaria
        </Link>
      </p>
    </form>
  );
}

/** One-click sign-in for the demo accounts. Shown only in demo mode. */
export function DemoLogin({ demo }: { demo: DemoAccount[] }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  if (demo.length === 0) return null;
  return (
    <div className="mt-10 border-t border-line pt-6">
      <p className="eyebrow mb-3">Contas de demonstração</p>
      {state.error && (
        <p role="alert" className="mb-3 rounded-xl bg-fail-soft px-3 py-2 text-[13px] font-medium text-fail">
          {state.error}
        </p>
      )}
      <div className="grid gap-2">
        {demo.map((d) => (
          // A real form per account, so it works before JavaScript loads.
          <form key={d.email} action={action}>
            <input type="hidden" name="email" value={d.email} />
            <input type="hidden" name="password" value={d.password} />
            <button
              disabled={pending}
              className="flex w-full items-center justify-between rounded-xl border border-line bg-surface px-4 py-3 text-left transition-colors hover:border-rio/40 hover:bg-rio-soft/40"
            >
              <span>
                <span className="block text-[14px] font-semibold">{d.label}</span>
                <span className="block text-[12px] text-ink-3">{d.name}</span>
              </span>
              <span className="text-[13px] font-semibold text-rio">Entrar →</span>
            </button>
          </form>
        ))}
      </div>
    </div>
  );
}
