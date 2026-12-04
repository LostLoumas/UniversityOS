import { requirePermission } from "@/lib/auth";
import { getDb } from "@/db";
import { getDefaultScheme, rulesFromScheme } from "@/lib/dal/rules";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { RegulationForm } from "./regulation-form";

export const metadata = { title: "Regulamento de avaliação" };

export default async function RegulamentoPage() {
  const viewer = await requirePermission("regulamento.editar");
  const scheme = await getDefaultScheme(await getDb(), viewer.tenantId);

  return (
    <>
      <PageHeader
        eyebrow="Configuração académica"
        title="Regulamento de avaliação"
        description="Escala, ponderações e regras de exame usadas para calcular as notas finais. Cada curso ou disciplina pode ter o seu próprio regulamento; este é o geral da universidade. As alterações aplicam-se às pautas ainda não validadas: as validadas e publicadas mantêm as regras com que foram validadas."
      />
      {scheme ? (
        <RegulationForm schemeId={scheme.id} name={scheme.name} rules={rulesFromScheme(scheme)} />
      ) : (
        <Card>
          <EmptyState title="Sem regulamento definido" />
        </Card>
      )}
    </>
  );
}
