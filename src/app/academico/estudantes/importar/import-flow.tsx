"use client";

import { useActionState, useState } from "react";
import { FileUp, Printer } from "lucide-react";
import { importStudentsAction, previewImportAction, type ImportState } from "@/app/actions/registration";
import { ActivationSlip, type SlipInstitution } from "@/components/activation-slip";
import { PrintButton } from "@/components/print-button";
import { Pill } from "@/components/ui";
import { STUDENT_COLUMNS } from "@/lib/registration";

const LABEL = Object.fromEntries(STUDENT_COLUMNS.map((c) => [c.key, c.label])) as Record<string, string>;

async function step(prev: ImportState, form: FormData) {
  return form.get("step") === "import" ? importStudentsAction(prev, form) : previewImportAction(prev, form);
}

export function ImportFlow(props: { institution: SlipInstitution; origin: string }) {
  const [round, setRound] = useState(0);
  return <Flow key={round} {...props} restart={() => setRound((r) => r + 1)} />;
}

function Flow({ institution, origin, restart }: { institution: SlipInstitution; origin: string; restart: () => void }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(step, {});
  const [fees, setFees] = useState(true);

  /* 3 — registered: the slips to print */
  if (state.slips) {
    const skipped = (state.rows?.length ?? 0) - state.slips.length;
    return (
      <div>
        <div className="no-print rise mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-pass-soft px-4 py-3 text-[14px] text-pass">
          <span>
            <b>{state.slips.length} estudantes registados</b>
            {skipped > 0 && <> · {skipped} linhas com erros ficaram de fora: corrija-as e importe só essas.</>}
          </span>
          <div className="flex gap-2">
            <PrintButton className="btn btn-primary">
              <Printer size={16} /> Imprimir {state.slips.length} comprovativos
            </PrintButton>
            <button type="button" className="btn btn-quiet" onClick={restart}>
              Importar outro ficheiro
            </button>
          </div>
        </div>
        <p className="no-print mb-4 text-[13px] text-ink-3">
          Imprima agora: os códigos não voltam a ser mostrados. Se um se perder, gere um novo na ficha do estudante.
        </p>
        <div className="grid gap-5 xl:grid-cols-2 print:block">
          {state.slips.map((s) => (
            <ActivationSlip
              key={s.studentId}
              student={s}
              code={s.activationCode}
              expiresAt={s.activationExpiresAt}
              institution={institution}
              origin={origin}
            />
          ))}
        </div>
      </div>
    );
  }

  /* 2 — preview */
  if (state.rows && state.csv) {
    const invalid = state.rows.length - (state.validCount ?? 0);
    const blocked = (state.missing?.length ?? 0) > 0;
    return (
      <div className="space-y-4">
        <div className="card rise flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="text-[15px] font-semibold">{state.fileName}</p>
            <p className="mt-0.5 text-[13px] text-ink-2">
              <b className="text-pass">{state.validCount} prontos a registar</b>
              {invalid > 0 && (
                <>
                  {" · "}
                  <b className="text-fail">{invalid} com erros</b> (não serão registados)
                </>
              )}
            </p>
          </div>
          <form action={action} className="flex flex-wrap items-center gap-4">
            <input type="hidden" name="step" value="import" />
            <input type="hidden" name="csv" value={state.csv} />
            <label className="flex items-center gap-2 text-[14px]">
              <input
                type="checkbox"
                name="generateFees"
                checked={fees}
                onChange={(e) => setFees(e.target.checked)}
                className="size-4 accent-[var(--color-rio)]"
              />
              Lançar matrícula e propinas
            </label>
            <button type="button" className="btn btn-quiet" onClick={restart}>
              Escolher outro ficheiro
            </button>
            <button className="btn btn-primary" disabled={pending || blocked || !state.validCount}>
              {pending ? "A registar…" : `Registar ${state.validCount} estudantes`}
            </button>
          </form>
        </div>

        {state.error && <Alert>{state.error}</Alert>}
        {blocked && (
          <Alert>
            Faltam colunas obrigatórias: {state.missing!.map((k) => LABEL[k] ?? k).join(", ")}. Use o modelo.
          </Alert>
        )}
        {state.unknown && state.unknown.length > 0 && (
          <p className="text-[13px] text-ink-3">Colunas ignoradas: {state.unknown.join(", ")}.</p>
        )}

        <div className="card rise overflow-x-auto">
          <table className="table-academic">
            <thead>
              <tr>
                <th className="w-16">Linha</th>
                <th>Nome</th>
                <th>BI</th>
                <th>Curso · ano · turma</th>
                <th>Verificação</th>
              </tr>
            </thead>
            <tbody>
              {[...state.rows]
                .sort((a, b) => Number(!!a.data) - Number(!!b.data))
                .map((r) => (
                  <tr key={r.line} className={r.errors ? "bg-fail-soft/40" : undefined}>
                    <td className="font-mono text-[13px] text-ink-3 tabular">{r.line}</td>
                    <td className="font-medium">{r.data?.fullName ?? r.input.nome}</td>
                    <td className="font-mono text-[13px]">{r.input.bi}</td>
                    <td className="text-ink-2">
                      {[r.input.curso, r.input.ano && `${r.input.ano}.º`, r.input.turma].filter(Boolean).join(" · ")}
                    </td>
                    <td>
                      {r.errors ? (
                        <ul className="space-y-0.5 text-[13px] text-fail">
                          {Object.entries(r.errors).map(([k, msg]) => (
                            <li key={k}>
                              <b>{LABEL[k]?.split(" (")[0] ?? k}:</b> {msg}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <Pill t="pass">Pronto</Pill>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  /* 1 — choose the file */
  return (
    <form action={action} className="card rise p-5 md:p-6">
      <input type="hidden" name="step" value="preview" />
      <label className="group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-line-strong px-6 py-10 text-center transition-colors hover:border-rio/50 hover:bg-rio-soft/30 has-[:focus-visible]:border-rio">
        <FileUp size={28} className="text-ink-3 group-hover:text-rio" />
        <span className="text-[15px] font-semibold">Escolher ficheiro CSV</span>
        <span className="text-[13px] text-ink-3">Até 1000 estudantes por ficheiro. Nada é registado antes de rever.</span>
        <input
          type="file"
          name="file"
          accept=".csv,text/csv"
          required
          className="mt-2 text-[13px] file:mr-3 file:rounded-lg file:border-0 file:bg-sunken file:px-3 file:py-1.5 file:font-semibold"
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
        />
      </label>
      {state.error && <div className="mt-4"><Alert>{state.error}</Alert></div>}
      {pending && <p className="mt-4 text-[13px] text-ink-3">A verificar o ficheiro…</p>}
    </form>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-xl bg-fail-soft px-4 py-3 text-[13px] font-medium text-fail">
      {children}
    </p>
  );
}
