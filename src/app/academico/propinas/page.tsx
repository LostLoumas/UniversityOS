import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { listFeePlans } from "@/lib/dal/registration";
import { listResitFeeExemptions } from "@/lib/dal/recurso-fees";
import { formatDate } from "@/lib/locale";
import { can } from "@/lib/permissions";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { FeePlanForm } from "./fee-plan-form";

export const metadata = { title: "Propinas · Área Académica" };

export default async function FeePlansPage() {
  const viewer = await requirePermission("propinas.editar");
  const [{ academicYear, rows, resitDefaults }, exemptions] = await Promise.all([listFeePlans(viewer), listResitFeeExemptions(viewer)]);
  const records = can(viewer, "estudantes.registar");

  // The twelve months from the start of the academic year.
  const monthOptions = academicYear
    ? Array.from({ length: 12 }, (_, i) => {
        const [y, m] = academicYear.startsOn.split("-").map(Number);
        const d = new Date(Date.UTC(y, m - 1 + i, 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      })
    : [];

  return (
    <>
      <PageHeader
        eyebrow="Secretaria e tesouraria"
        title="Propinas"
        description={`Valores lançados a cada estudante registado${academicYear ? ` em ${academicYear.label}` : ""}: a matrícula e uma propina por mês, a partir do mês do registo. O curso pode ter também as suas taxas de recurso e da época especial; sem elas, valem as da universidade. Alterar o plano não muda facturas já emitidas.`}
      />
      {!academicYear ? (
        <Card>
          <EmptyState title="Sem ano lectivo actual" />
        </Card>
      ) : (
        <div className="space-y-6">
          {rows.map((r) => (
            <Card key={r.courseId}>
              <CardHeader
                title={r.course}
                subtitle={<span className="font-mono">{r.code}</span>}
                action={r.plan ? <Pill t="pass">Definido</Pill> : <Pill t="warn">Por definir</Pill>}
              />
              <FeePlanForm courseId={r.courseId} plan={r.plan} monthOptions={monthOptions} resitDefaults={resitDefaults} />
            </Card>
          ))}
        </div>
      )}
      <Card className="mt-6">
        <CardHeader
          title="Isentos das taxas de exame"
          subtitle="Estudantes a quem não se cobram as taxas de recurso nem da época especial. A isenção dá-se e termina na ficha de cada estudante, com o motivo."
          action={<Pill t="neutral">{exemptions.length}</Pill>}
        />
        {exemptions.length === 0 ? (
          <p className="border-t border-line px-5 py-4 text-[14px] text-ink-2">Nenhum estudante isento.</p>
        ) : (
          <ul className="divide-y divide-line border-t border-line text-[14px]">
            {exemptions.map((e) => (
              <li key={e.studentId} className="grid gap-1 px-5 py-3 sm:grid-cols-[1fr_auto] sm:items-baseline sm:gap-4">
                <div className="min-w-0">
                  <p>
                    <span className="font-mono text-[12px] text-ink-3">{e.number}</span>{" "}
                    {records ? (
                      <Link href={`/academico/estudantes/${e.studentId}`} className="font-medium hover:underline">
                        {e.name}
                      </Link>
                    ) : (
                      <span className="font-medium">{e.name}</span>
                    )}{" "}
                    <span className="text-[13px] text-ink-3">· {e.course}</span>
                  </p>
                  <p className="text-[13px] text-ink-2">{e.reason}</p>
                </div>
                <p className="text-[12px] text-ink-3 sm:text-right">
                  Desde {formatDate(e.at)}
                  {e.by && <> por {e.by}</>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
