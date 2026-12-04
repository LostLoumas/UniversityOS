import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getRegulation, RegulationError } from "@/lib/dal/regulations";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { assignRegulationAction, deleteRegulationAction } from "@/app/actions/regulation";
import { ordinalYear } from "@/lib/locale";
import { RegulationForm } from "../regulation-form";

export const metadata = { title: "Regulamento de avaliação" };

const DONE: Record<string, string> = { criado: "Regulamento criado com as regras do regulamento geral. Ajuste-as e escolha onde se aplica." };

export default async function RegulationPage({ params, searchParams }: PageProps<"/academico/regulamento/[id]">) {
  const viewer = await requirePermission("regulamento.editar");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const reg = await getRegulation(viewer, id).catch((e) => {
    if (e instanceof RegulationError) notFound();
    throw e;
  });
  const feito = typeof sp.feito === "string" ? DONE[sp.feito] : undefined;

  return (
    <>
      <Link href="/academico/regulamento" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Regulamentos
      </Link>
      <PageHeader
        eyebrow={reg.isDefault ? "Regulamento geral" : "Regulamento de avaliação"}
        title={reg.name}
        description={
          reg.isDefault
            ? "Aplica-se a todos os cursos e disciplinas que não seguem outro regulamento."
            : "Aplica-se só aos cursos e disciplinas escolhidos abaixo. As pautas ainda não validadas seguem as alterações; as validadas mantêm as regras com que foram validadas."
        }
      />
      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}
      <RegulationForm key={reg.id} schemeId={reg.id} name={reg.name} rules={reg.rules} />

      {!reg.isDefault && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
          <Card>
            <CardHeader
              title="Onde se aplica"
              subtitle="Um curso escolhido aplica-o a todas as suas disciplinas, menos às que tenham regulamento próprio. Uma disciplina escolhida segue-o seja qual for o do curso."
            />
            <ActionForm action={assignRegulationAction.bind(null, reg.id)} submitLabel="Guardar onde se aplica" className="grid gap-5 px-5 pb-5">
              <fieldset>
                <legend className="eyebrow mb-2">Cursos</legend>
                <div className="grid gap-1 sm:grid-cols-2">
                  {reg.courses.map((c) => (
                    <Choice key={c.id} name="curso" value={c.id} checked={c.schemeId === reg.id} other={c.schemeId !== reg.id ? c.schemeName : null}>
                      <span className="font-mono text-[12px] text-ink-3">{c.code}</span> {c.name}
                    </Choice>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="eyebrow mb-2">Disciplinas</legend>
                <div className="grid gap-2">
                  {reg.courses.map((c) => {
                    const own = reg.disciplines.filter((d) => d.courseId === c.id);
                    if (!own.length) return null;
                    const chosen = own.filter((d) => d.schemeId === reg.id).length;
                    return (
                      <details key={c.id} open={chosen > 0} className="rounded-[12px] border border-line">
                        <summary className="cursor-pointer px-3 py-2 text-[14px] font-medium text-ink">
                          {c.name}{" "}
                          <span className="font-normal text-ink-3">
                            · {own.length} disciplinas{chosen ? `, ${chosen} com este regulamento` : ""}
                          </span>
                        </summary>
                        <div className="grid gap-1 border-t border-line p-2 sm:grid-cols-2">
                          {own.map((d) => (
                            <Choice key={d.id} name="disciplina" value={d.id} checked={d.schemeId === reg.id} other={d.schemeId !== reg.id ? d.schemeName : null}>
                              <span className="font-mono text-[12px] text-ink-3">{d.code}</span> {d.name}
                              <span className="block text-[12px] text-ink-3">
                                {ordinalYear(d.yearOfStudy)}, {d.semester}.º semestre
                              </span>
                            </Choice>
                          ))}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </fieldset>
            </ActionForm>
          </Card>
          <Card className="self-start">
            <CardHeader title="Apagar regulamento" />
            <div className="px-5 pb-5">
              {reg.sheets > 0 ? (
                <p className="text-[13px] text-ink-2">
                  Já há {reg.sheets === 1 ? "1 pauta avaliada" : `${reg.sheets} pautas avaliadas`} com este regulamento: fica para o histórico. Para deixar de o usar, retire-o dos cursos e disciplinas.
                </p>
              ) : (
                <ActionForm
                  action={deleteRegulationAction.bind(null, reg.id)}
                  submitLabel="Apagar"
                  pendingLabel="A apagar…"
                  variant="danger"
                  confirm={`Apagar o regulamento "${reg.name}"?`}
                  className="grid gap-3"
                >
                  <p className="text-[13px] text-ink-2">Só se apaga um regulamento que nenhuma pauta usou e que não se aplica a nenhum curso nem disciplina.</p>
                </ActionForm>
              )}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

function Choice({
  name,
  value,
  checked,
  other,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  other: string | null;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-[8px] px-2 py-1.5 text-[14px] hover:bg-canvas">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} className="mt-0.5 size-4 shrink-0 accent-rio" />
      <span className="min-w-0">
        {children}
        {other && <span className="block text-[12px] text-warn">Segue agora: {other}</span>}
      </span>
    </label>
  );
}
