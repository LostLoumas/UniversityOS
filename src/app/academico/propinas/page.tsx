import { requireRole } from "@/lib/auth";
import { listFeePlans } from "@/lib/dal/registration";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { FeePlanForm } from "./fee-plan-form";

export const metadata = { title: "Propinas · Área Académica" };

export default async function FeePlansPage() {
  const viewer = await requireRole("academic_admin", "institution_admin", "finance");
  const { academicYear, rows } = await listFeePlans(viewer);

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
        description={`Valores lançados a cada estudante registado${academicYear ? ` em ${academicYear.label}` : ""}: a matrícula e uma propina por mês, a partir do mês do registo. Alterar o plano não muda facturas já emitidas.`}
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
              <FeePlanForm courseId={r.courseId} plan={r.plan} monthOptions={monthOptions} />
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
