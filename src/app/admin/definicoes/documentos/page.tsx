import { requirePermission } from "@/lib/auth";
import { listDocumentTypes } from "@/lib/dal/document-types";
import {
  createDocumentTypeAction,
  deleteDocumentTypeAction,
  moveDocumentTypeAction,
  setDocumentTypeRequestableAction,
  updateDocumentTypeAction,
} from "@/app/actions/document-types";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, PageHeader, Pill } from "@/components/ui";
import { DOCUMENT_MODELS, MAX_DOCUMENT_TYPES } from "@/lib/documents";
import { kzInput } from "@/lib/finance";
import { formatKz } from "@/lib/locale";
import { SettingsTabs } from "../tabs";
import { DocumentTypeFields } from "./fields";

export const metadata = { title: "Documentos · Definições · Administração" };

const LABELS = { label: "Nome", hint: "Explicação", days: "Prazo", fee: "Emolumento", model: "O que diz", body: "Texto" };

const times = (n: number) => (n === 1 ? "1 vez" : `${n} vezes`);

export default async function DocumentTypesPage() {
  const viewer = await requirePermission("admin.definicoes");
  const types = await listDocumentTypes(viewer);
  const open = types.filter((t) => t.requestable).length;

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Definições da universidade"
        description="Os documentos que os estudantes pedem à Secretaria no portal: o nome, o que dizem, o prazo e o emolumento de cada um."
      />
      <SettingsTabs current="documentos" />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader
            title="Documentos"
            subtitle={`${open} na lista dos estudantes, por esta ordem. Um documento já pedido não se apaga: retira-se da lista, e os pedidos em curso continuam.`}
          />
          <ul className="divide-y divide-line border-t border-line" aria-label="Documentos da universidade">
            {types.map((t, i) => (
              <li key={t.id} aria-labelledby={`tipo-${t.code}`} className="px-5 py-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span id={`tipo-${t.code}`}>{t.label}</span>
                      {!t.requestable && <Pill>Retirado</Pill>}
                    </p>
                    <p className="mt-0.5 text-[13px] text-ink-2">{t.hint}</p>
                    <p className="mt-1 text-[12px] text-ink-3">
                      {DOCUMENT_MODELS[t.model].label} · {t.days} dias úteis · {t.feeCents ? formatKz(t.feeCents) : "sem custo"} ·{" "}
                      {t.requests ? `pedido ${times(t.requests)}${t.open ? `, ${t.open} em curso` : ""}` : "nunca pedido"}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <ActionForm
                      action={moveDocumentTypeAction.bind(null, t.id, "up")}
                      submitLabel="Subir"
                      pendingLabel="…"
                      variant="quiet"
                      className={`[&_.btn]:px-2 [&_.btn]:py-0.5 [&_.btn]:text-[12px] [&_[role=status]]:sr-only ${i === 0 ? "invisible" : ""}`}
                    />
                    <ActionForm
                      action={moveDocumentTypeAction.bind(null, t.id, "down")}
                      submitLabel="Descer"
                      pendingLabel="…"
                      variant="quiet"
                      className={`[&_.btn]:px-2 [&_.btn]:py-0.5 [&_.btn]:text-[12px] [&_[role=status]]:sr-only ${i === types.length - 1 ? "invisible" : ""}`}
                    />
                  </div>
                </div>
                <details className="group mt-2">
                  <summary className="inline-block cursor-pointer text-[13px] font-semibold text-rio select-none">
                    Alterar <span className="sr-only">{t.label}</span>
                  </summary>
                  <ActionForm
                    action={updateDocumentTypeAction.bind(null, t.id)}
                    submitLabel="Guardar"
                    fieldLabels={LABELS}
                    className="mt-3 grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-2"
                    footerClassName="sm:col-span-2"
                  >
                    <DocumentTypeFields
                      idPrefix={t.code}
                      modelLocked={t.requests > 0}
                      value={{ label: t.label, hint: t.hint, days: t.days, fee: t.feeCents ? kzInput(t.feeCents) : "", model: t.model, body: t.body }}
                    />
                  </ActionForm>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <ActionForm
                      action={setDocumentTypeRequestableAction.bind(null, t.id, !t.requestable)}
                      submitLabel={t.requestable ? "Retirar da lista" : "Voltar a aceitar pedidos"}
                      variant="quiet"
                      confirm={t.requestable ? `Os estudantes deixam de poder pedir ${t.label}?` : undefined}
                      className="[&_.btn]:text-[13px]"
                    />
                    {t.requests === 0 && (
                      <ActionForm
                        action={deleteDocumentTypeAction.bind(null, t.id)}
                        submitLabel="Apagar"
                        variant="danger"
                        confirm={`Apagar ${t.label}? Nunca foi pedido.`}
                        className="[&_.btn]:text-[13px]"
                      />
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="self-start">
          <CardHeader
            title="Novo documento"
            subtitle={
              types.length >= MAX_DOCUMENT_TYPES
                ? `Já tem ${MAX_DOCUMENT_TYPES} documentos, o máximo. Apague um que nunca foi pedido para criar outro.`
                : "Entra no fim da lista e os estudantes podem pedi-lo logo."
            }
          />
          {types.length < MAX_DOCUMENT_TYPES && (
            /* Keyed so the form empties once a kind is added. */
            <ActionForm
              key={types.length}
              action={createDocumentTypeAction}
              submitLabel="Criar documento"
              fieldLabels={LABELS}
              className="grid gap-4 px-5 pb-5 sm:grid-cols-2"
              footerClassName="sm:col-span-2"
            >
              <DocumentTypeFields idPrefix="novo" />
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
