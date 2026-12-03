import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { getInstitutionHeader, getStudentForSecretaria } from "@/lib/dal/registration";
import { siteOrigin } from "@/lib/origin";
import { Card, CardHeader, PageHeader, Pill, TextLink } from "@/components/ui";
import {
  ENROLLMENT_LABEL,
  REGIME_LABEL,
  formatAddress,
  formatDate,
  formatDateTime,
  formatKz,
  formatPhone,
  ordinalYear,
} from "@/lib/locale";
import { ACTIVATION_MAX_ATTEMPTS } from "@/lib/registration";
import { ReissueCode } from "./reissue";

export const metadata = { title: "Ficha do estudante" };

export default async function StudentRecordPage({ params }: PageProps<"/academico/estudantes/[id]">) {
  const viewer = await requireRole("academic_admin", "institution_admin");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [rec, institution, origin] = await Promise.all([
    getStudentForSecretaria(viewer, id),
    getInstitutionHeader(viewer),
    siteOrigin(),
  ]);
  if (!rec) notFound();
  const { student, user, activation } = rec;
  const now = new Date();

  const codeStatus = !activation
    ? null
    : activation.usedAt
      ? `Usado a ${formatDateTime(activation.usedAt)}`
      : activation.revokedAt
        ? "Substituído por um código mais recente"
        : activation.failedAttempts >= ACTIVATION_MAX_ATTEMPTS
          ? "Bloqueado após tentativas erradas"
          : activation.expiresAt < now
            ? `Expirou a ${formatDateTime(activation.expiresAt)}`
            : `Válido até ${formatDateTime(activation.expiresAt)}`;

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/academico/estudantes">← Estudantes</TextLink>}
        title={user.fullName}
        description={
          <span className="font-mono text-[14px]">
            {student.studentNumber} · {user.email}
          </span>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Matrícula" />
            <Dl
              rows={[
                ["Curso", rec.course],
                ["Ano curricular", ordinalYear(student.currentYearOfStudy)],
                ["Turma", rec.classCode ?? "Por atribuir"],
                ["Regime", REGIME_LABEL[student.regime]],
                ["Estado", ENROLLMENT_LABEL[student.status]],
                ["Ano de ingresso", String(student.admissionYear)],
                ["Disciplinas inscritas", String(rec.disciplines)],
                ["Facturas", rec.fees.invoices ? `${rec.fees.invoices} · ${formatKz(rec.fees.total)}` : "Nenhuma"],
              ]}
            />
          </Card>
          <Card>
            <CardHeader title="Dados pessoais" />
            <Dl
              rows={[
                ["N.º do BI", <span key="bi" className="font-mono">{user.biNumber ?? "—"}</span>],
                ["Data de nascimento", user.birthDate ? formatDate(user.birthDate) : "—"],
                ["Género", user.gender === "F" ? "Feminino" : user.gender === "M" ? "Masculino" : "—"],
                ["Telefone", formatPhone(user.phone)],
                ["Email pessoal", user.personalEmail ?? "—"],
                ["Morada", formatAddress(user) || "—"],
              ]}
            />
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">Acesso ao portal</h2>
              {rec.activated ? <Pill t="pass">Conta activa</Pill> : <Pill t="warn">Por activar</Pill>}
            </div>
            <p className="mt-2 text-[13px] text-ink-2">
              {rec.activated
                ? "O estudante já escolheu a palavra-passe. Se a esqueceu, gere um código para repor o acesso."
                : "O estudante ainda não activou a conta. Se perdeu o comprovativo, gere um novo código."}
            </p>
            {codeStatus && <p className="mt-3 text-[12px] text-ink-3">Último código: {codeStatus}.</p>}
            <div className="mt-4">
              <ReissueCode
                studentId={student.id}
                activated={rec.activated}
                institution={institution}
                origin={origin}
                student={{
                  fullName: user.fullName,
                  studentNumber: student.studentNumber,
                  email: user.email,
                  course: rec.course,
                  classCode: rec.classCode,
                  yearOfStudy: student.currentYearOfStudy,
                }}
              />
            </div>
          </Card>
          <p className="no-print px-1 text-[12px] text-ink-3">
            Registado a {formatDateTime(student.registeredAt)}
            {rec.registeredByName && <> por {rec.registeredByName}</>}.
          </p>
        </aside>
      </div>
    </>
  );
}

function Dl({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 px-5 pb-5 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="border-t border-line py-3">
          <dt className="text-[12px] text-ink-3">{k}</dt>
          <dd className="mt-0.5 text-[14px] font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
