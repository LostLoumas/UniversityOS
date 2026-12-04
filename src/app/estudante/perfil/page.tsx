import { requireRole } from "@/lib/auth";
import { getStudentProfile } from "@/lib/dal/student";
import { getOwnAccount } from "@/lib/dal/account";
import { AccountSecurity } from "@/components/account-panel";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { ENROLLMENT_LABEL, formatAddress, formatDate, formatPhone, ordinalYear, REGIME_LABEL } from "@/lib/locale";

export const metadata = { title: "Perfil" };

export default async function PerfilPage() {
  const viewer = await requireRole("student");
  const [p, account] = await Promise.all([getStudentProfile(viewer), getOwnAccount(viewer)]);
  const u = p.user;

  return (
    <>
      <PageHeader eyebrow="Conta" title={u.fullName} description={`N.º de estudante ${p.studentNumber}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Dados pessoais" subtitle="Para corrigir algum dado, dirija-se à secretaria." />
          <Rows
            rows={[
              ["Bilhete de Identidade", <span key="bi" className="font-mono">{u.biNumber ?? "—"}</span>],
              ["Data de nascimento", u.birthDate ? formatDate(u.birthDate) : "—"],
              ["Telefone", <span key="tel" className="tabular">{formatPhone(u.phone)}</span>],
              ["Email institucional", u.email],
              ["Morada", formatAddress(u) || "—"],
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Dados académicos" />
          <Rows
            rows={[
              ["Curso", `${p.degree} em ${p.course}`],
              ["Faculdade", p.faculty],
              ["Departamento", p.department],
              ["Ano curricular", ordinalYear(p.yearOfStudy)],
              ["Turma", p.classCode ?? "—"],
              ["Regime", REGIME_LABEL[p.regime]],
              ["Matrícula", ENROLLMENT_LABEL[p.status]],
              ["Ano de ingresso", String(p.admissionYear)],
            ]}
          />
        </Card>
        <AccountSecurity sessions={account.sessions} student />
      </div>
    </>
  );
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-line">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[150px_1fr] gap-4 px-5 py-3 text-[14px]">
          <dt className="text-ink-3">{k}</dt>
          <dd className="text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
