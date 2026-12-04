import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listRegulations } from "@/lib/dal/regulations";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { createRegulationAction } from "@/app/actions/regulation";
import { rulesSummary } from "./summary";

export const metadata = { title: "Regulamentos de avaliação" };

const DONE: Record<string, string> = { apagado: "Regulamento apagado." };

export default async function RegulamentoPage({ searchParams }: PageProps<"/academico/regulamento">) {
  const viewer = await requirePermission("regulamento.editar");
  const [schemes, sp] = await Promise.all([listRegulations(viewer), searchParams]);
  const feito = typeof sp.feito === "string" ? DONE[sp.feito] : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Configuração académica"
        title="Regulamentos de avaliação"
        description="Escala, ponderações e regras de exame usadas para calcular as notas finais. O regulamento geral aplica-se a todos os cursos; um curso ou uma disciplina pode seguir outro (o da disciplina conta primeiro, depois o do curso). As alterações aplicam-se às pautas ainda não validadas: as validadas e publicadas mantêm as regras com que foram validadas."
      />
      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="grid content-start gap-4">
          {schemes.length === 0 && (
            <Card>
              <EmptyState title="Sem regulamento definido" />
            </Card>
          )}
          {schemes.map((r) => {
            const applies = r.isDefault
              ? `Todos os cursos sem regulamento próprio (${r.coursesByDefault}) e as suas disciplinas`
              : [
                  ...r.courses.map((c) => `Curso ${c.code}`),
                  ...r.disciplines.map((d) => d.code),
                ].join(" · ") || "Ainda não se aplica a nenhum curso nem disciplina";
            return (
              <Link key={r.id} href={`/academico/regulamento/${r.id}`} className="card rise group block p-5 transition-colors hover:border-line-strong">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-ink">
                      {r.name}
                      {r.isDefault && <Pill t="rio">Geral</Pill>}
                    </h2>
                    <p className="mt-1 text-[14px] text-ink-2">{rulesSummary(r.rules)}</p>
                    <p className="mt-2 text-[13px] text-ink-3">
                      <span className="font-semibold text-ink-2">Aplica-se a: </span>
                      {applies}
                    </p>
                  </div>
                  <ChevronRight className="mt-1 size-5 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </div>
              </Link>
            );
          })}
        </div>
        <Card className="self-start">
          <CardHeader title="Novo regulamento" subtitle="Começa com as regras do regulamento geral; depois ajuste-as e escolha onde se aplica." />
          <div className="px-5 pb-5">
            <ActionForm action={createRegulationAction} submitLabel="Criar regulamento" pendingLabel="A criar…" fieldLabels={{ nome: "Nome" }} className="grid gap-3">
              <FormField label="Nome">
                <input name="nome" required minLength={3} maxLength={80} className="field" placeholder="Ex.: Regulamento das disciplinas práticas" />
              </FormField>
            </ActionForm>
          </div>
        </Card>
      </div>
    </>
  );
}
