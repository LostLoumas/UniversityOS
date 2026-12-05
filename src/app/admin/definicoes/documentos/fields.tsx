"use client";

import { useState } from "react";
import { FormField } from "@/components/form-field";
import { BODY_FIELDS, DOCUMENT_MODEL_KEYS, DOCUMENT_MODELS, type DocumentModel } from "@/lib/documents";

export type DocumentTypeValue = { label: string; hint: string; days: number; fee: string; model: DocumentModel; body: string | null };

const EXAMPLE =
  "Para os devidos efeitos, declara-se que {nome}, portador(a) do Bilhete de Identidade n.º {bi}, estudante n.º {numero}, está matriculado(a) no {ano} ano do curso de {grau} em {curso}, no ano lectivo {ano_lectivo}, e não beneficia de outra bolsa de estudo.";

/**
 * The fields of a kind of document. The text box appears for "texto" only;
 * a kind already asked for shows its model without letting it change.
 */
export function DocumentTypeFields({ value, modelLocked = false, idPrefix }: { value?: DocumentTypeValue; modelLocked?: boolean; idPrefix: string }) {
  const [model, setModel] = useState<DocumentModel>(value?.model ?? "matricula");
  return (
    <>
      <FormField label="Nome" className="sm:col-span-2" hint="Como o estudante o vê na lista e como aparece no topo do documento.">
        <input name="label" required maxLength={80} defaultValue={value?.label} className="field" autoComplete="off" />
      </FormField>
      <FormField label="Explicação" className="sm:col-span-2" hint="Uma frase: o que o documento confirma.">
        <input name="hint" required maxLength={200} defaultValue={value?.hint} className="field" autoComplete="off" />
      </FormField>
      <FormField label="Prazo indicativo" hint="Dias úteis, de 1 a 60.">
        <div className="flex items-center gap-2">
          <input name="days" required inputMode="numeric" defaultValue={value?.days ?? 3} className="field w-20 tabular" />
          <span className="text-[14px] text-ink-2">dias úteis</span>
        </div>
      </FormField>
      <FormField label="Emolumento" required={false} hint="Vazio ou 0 = sem custo. Vale para os pedidos seguintes.">
        <div className="flex items-center gap-2">
          <input name="fee" inputMode="decimal" defaultValue={value?.fee ?? ""} placeholder="0,00" className="field w-36 text-right tabular" />
          <span className="text-[14px] text-ink-2">Kz</span>
        </div>
      </FormField>
      <FormField
        label="O que diz"
        className="sm:col-span-2"
        hint={modelLocked ? "Já foi pedido: o que diz não muda. Para outro texto, crie outro documento e retire este." : DOCUMENT_MODELS[model].says}
      >
        {modelLocked ? (
          <>
            <input type="hidden" name="model" value={model} />
            <select disabled value={model} className="field">
              <option value={model}>{DOCUMENT_MODELS[model].label}</option>
            </select>
          </>
        ) : (
          <select name="model" value={model} onChange={(e) => setModel(e.target.value as DocumentModel)} className="field">
            {DOCUMENT_MODEL_KEYS.map((m) => (
              <option key={m} value={m}>
                {DOCUMENT_MODELS[m].label}
              </option>
            ))}
          </select>
        )}
      </FormField>
      {model === "texto" && (
        <div className="sm:col-span-2">
          <FormField label="Texto" hint="Uma linha em branco separa parágrafos. O pedido do estudante (para que efeito) e a fórmula final juntam-se sozinhos.">
            <textarea
              name="body"
              required
              rows={6}
              maxLength={2000}
              defaultValue={value?.body ?? ""}
              placeholder={EXAMPLE}
              aria-describedby={`${idPrefix}-fields`}
              className="field h-auto py-2 leading-relaxed"
            />
          </FormField>
          <div id={`${idPrefix}-fields`} className="mt-2 text-[12px] text-ink-3">
            <p className="font-semibold text-ink-2">Campos que pode usar, entre chavetas:</p>
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {Object.entries(BODY_FIELDS).map(([k, v]) => (
                <li key={k}>
                  <code className="font-mono text-ink">{`{${k}}`}</code> {v}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
