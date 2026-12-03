import { Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getInstitutionHeader, getRegistrationContext } from "@/lib/dal/registration";
import { siteOrigin } from "@/lib/origin";
import { PageHeader, TextLink } from "@/components/ui";
import { STUDENT_COLUMNS } from "@/lib/registration";
import { REGIME_LABEL } from "@/lib/locale";
import { ImportFlow } from "./import-flow";

export const metadata = { title: "Importar estudantes" };

export default async function ImportStudentsPage() {
  const viewer = await requireRole("academic_admin", "institution_admin");
  const [ctx, institution, origin] = await Promise.all([
    getRegistrationContext(viewer),
    getInstitutionHeader(viewer),
    siteOrigin(),
  ]);

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/academico/estudantes">← Estudantes</TextLink>}
        title="Importar estudantes"
        description="Registe a lista de admitidos de uma vez. Primeiro verificamos cada linha; só depois de rever confirma o registo."
        actions={
          // A plain link: the route returns a file download.
          <a href="/academico/estudantes/modelo" className="btn btn-quiet" download>
            <Download size={16} /> Descarregar modelo
          </a>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <ImportFlow institution={institution} origin={origin} />

        <aside className="no-print space-y-6 self-start">
          <section className="card rise p-5">
            <h2 className="text-[15px] font-semibold">Como preparar o ficheiro</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-4 text-[13px] text-ink-2">
              <li>Descarregue o modelo e abra-o no Excel.</li>
              <li>Uma linha por estudante. Apague a linha de exemplo.</li>
              <li>
                Guarde com <b>Ficheiro → Guardar como → CSV UTF-8</b>.
              </li>
            </ol>
            <details className="mt-4">
              <summary className="cursor-pointer text-[13px] font-semibold text-rio">Colunas do modelo</summary>
              <ul className="mt-2 space-y-1 text-[12px]">
                {STUDENT_COLUMNS.map((c) => (
                  <li key={c.key} className="flex justify-between gap-3">
                    <span className="font-mono text-ink">{c.key}</span>
                    <span className="text-right text-ink-3">
                      {c.label}
                      {!c.required && " · opcional"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </section>

          <section className="card rise p-5">
            <h2 className="text-[15px] font-semibold">Códigos a usar</h2>
            <p className="mt-1 text-[12px] text-ink-3">Turmas do ano lectivo {ctx.academicYear ?? "actual"}.</p>
            <ul className="mt-3 space-y-3 text-[13px]">
              {ctx.courses.map((c) => {
                const groups = ctx.classGroups.filter((g) => g.courseId === c.id);
                return (
                  <li key={c.id}>
                    <p>
                      <span className="font-mono font-semibold">{c.code}</span> <span className="text-ink-2">{c.name}</span>
                    </p>
                    <p className="mt-1 flex flex-wrap gap-1.5">
                      {groups.length ? (
                        groups.map((g) => (
                          <span key={g.id} title={REGIME_LABEL[g.regime]} className="rounded-md bg-sunken px-1.5 py-0.5 font-mono text-[12px]">
                            {g.code}
                          </span>
                        ))
                      ) : (
                        <span className="text-[12px] text-ink-3">Sem turmas</span>
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
