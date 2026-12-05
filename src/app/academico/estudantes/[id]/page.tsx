import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { getInstitutionHeader, getStudentForSecretaria } from "@/lib/dal/registration";
import { getOwedDisciplines, getStudentEditContext } from "@/lib/dal/student-records";
import { getRenewalSuggestion } from "@/lib/dal/renewal";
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
  formatTime,
  ordinalYear,
  WEEKDAYS,
} from "@/lib/locale";
import { ACTIVATION_MAX_ATTEMPTS } from "@/lib/registration";
import { ReissueCode } from "./reissue";
import { EnrolOwedForm, LeaveOwedForm, PersonalDataForm, RenewForm, StatusForm, TurmaForm } from "./record-forms";

export const metadata = { title: "Ficha do estudante" };

const DONE: Record<string, string> = {
  "dados-corrigidos": "Dados corrigidos. O estudante foi avisado.",
  "turma-alterada": "Turma ou regime alterados. As disciplinas e o horário do estudante já são os da turma.",
  "estado-matriculado": "Matrícula reactivada.",
  "estado-suspenso": "Matrícula suspensa. O estudante foi avisado com o motivo.",
  "estado-anulado": "Matrícula anulada. As propinas por pagar mantêm-se: a Tesouraria pode anulá-las.",
  "estado-concluido": "Conclusão do curso registada.",
  "matricula-renovada": "Matrícula renovada. O estudante foi avisado.",
  "disciplina-inscrita": "Inscrito na disciplina. O estudante foi avisado e já a vê no horário.",
  "disciplina-inscrita-choques": "Inscrito na disciplina e avisado. Atenção: há aulas ou provas à mesma hora no horário dele (ver abaixo).",
  "disciplina-retirada": "Inscrição retirada. O estudante foi avisado.",
};

export default async function StudentRecordPage({ params, searchParams }: PageProps<"/academico/estudantes/[id]">) {
  const viewer = await requirePermission("estudantes.registar");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [rec, edit, institution, origin, sp, renewal, owed] = await Promise.all([
    getStudentForSecretaria(viewer, id),
    getStudentEditContext(viewer, id),
    getInstitutionHeader(viewer),
    siteOrigin(),
    searchParams,
    getRenewalSuggestion(viewer, id),
    getOwedDisciplines(viewer, id),
  ]);
  if (!rec || !edit || !owed) notFound();
  const clashCount = owed.clashes.lessons.length + owed.clashes.exams.length;
  const feito = typeof sp.feito === "string" ? DONE[sp.feito] : undefined;
  const active = rec.student.status === "matriculado" || rec.student.status === "inscrito";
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

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}
      {active && edit.academicYear && !edit.currentEnrolment && (
        <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
          <strong className="font-semibold">Matrícula por renovar.</strong> O estudante não tem matrícula em {edit.academicYear.label}: renove-a ao lado.
        </p>
      )}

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
                [
                  "Matrículas por ano",
                  edit.history.length
                    ? edit.history.map((h) => `${h.year}: ${ordinalYear(h.yearOfStudy)}${h.status === "matriculado" ? "" : h.status === "concluido" ? " (concluído)" : ` (${ENROLLMENT_LABEL[h.status].toLowerCase()})`}`).join(" · ")
                    : "—",
                ],
              ]}
            />
            {active && edit.currentEnrolment && (
              <details className="group border-t border-line px-5 py-4">
                <summary className="cursor-pointer list-none text-[14px] font-semibold text-rio [&::-webkit-details-marker]:hidden">
                  Mudar de turma ou de regime
                </summary>
                <div className="mt-4">
                  <TurmaForm
                    studentId={rec.student.id}
                    groups={edit.classGroups}
                    classGroupId={rec.student.classGroupId}
                    regime={rec.student.regime}
                    yearOfStudy={rec.student.currentYearOfStudy}
                  />
                </div>
              </details>
            )}
          </Card>
          {(owed.taking.length > 0 || (active && owed.choices.length > 0) || clashCount > 0) && (
            <Card>
              <CardHeader
                title="Disciplinas de outras turmas"
                subtitle="Disciplinas em atraso de anos anteriores, feitas este ano com outra turma. As aulas e as provas entram no horário do estudante."
              />
              {clashCount > 0 && (
                <div role="alert" className="mx-5 mb-4 rounded-[14px] border border-warn/25 bg-warn-soft px-4 py-3 text-[14px] text-ink">
                  <p className="font-semibold">
                    {clashCount === 1 ? "Uma coincidência" : `${clashCount} coincidências`} no horário do estudante
                  </p>
                  <ul className="mt-1.5 space-y-1 text-[13px]">
                    {owed.clashes.exams.map(([a, b]) => (
                      <li key={`${a.id}:${b.id}`}>
                        Provas a {formatDate(a.startsAt)}: {a.discipline} ({a.classCode}, {formatTime(a.startsAt)}) e {b.discipline} ({b.classCode}, {formatTime(b.startsAt)})
                      </li>
                    ))}
                    {owed.clashes.lessons.map(([a, b]) => (
                      <li key={`${a.id}:${b.id}`}>
                        Aulas à {WEEKDAYS[a.weekday].toLowerCase()}: {a.discipline} ({a.classCode}, {a.startsAt}–{a.endsAt}) e {b.discipline} ({b.classCode}, {b.startsAt}–{b.endsAt})
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[12px] text-ink-2">Mude a data em Horários, ou combine com o docente como o estudante faz a prova ou a aula.</p>
                </div>
              )}
              {owed.taking.length > 0 && (
                <ul className="divide-y divide-line border-y border-line" aria-label="Disciplinas de outras turmas">
                  {owed.taking.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium">
                          {o.discipline} <span className="font-mono text-[12px] text-ink-3">{o.code}</span>
                        </span>
                        <span className="block text-[12px] text-ink-3">
                          Turma {o.classCode} · {o.semester} · {ordinalYear(o.yearOfStudy)}
                        </span>
                      </span>
                      {o.hasRecords ? (
                        <span className="text-[12px] text-ink-3">Com notas ou presenças</span>
                      ) : (
                        <LeaveOwedForm studentId={rec.student.id} offeringId={o.id} discipline={o.discipline} />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {active && owed.choices.length > 0 && (
                <details className="group px-5 py-4">
                  <summary className="cursor-pointer list-none text-[14px] font-semibold text-rio [&::-webkit-details-marker]:hidden">
                    Inscrever numa disciplina em atraso
                  </summary>
                  <div className="mt-4">
                    <EnrolOwedForm studentId={rec.student.id} choices={owed.choices} />
                  </div>
                </details>
              )}
            </Card>
          )}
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
            <details className="group border-t border-line px-5 py-4">
              <summary className="cursor-pointer list-none text-[14px] font-semibold text-rio [&::-webkit-details-marker]:hidden">
                Corrigir dados pessoais
              </summary>
              <div className="mt-4">
                <PersonalDataForm studentId={rec.student.id} user={user} />
              </div>
            </details>
          </Card>
        </div>

        <aside className="space-y-6">
          {active && edit.academicYear && !edit.currentEnrolment && (
            <Card className="p-5">
              <h2 className="text-[15px] font-semibold">Renovar matrícula</h2>
              <p className="mt-1 mb-4 text-[13px] text-ink-2">
                Para {edit.academicYear.label}. O estudante entra nas disciplinas da turma escolhida.
              </p>
              <RenewForm
                studentId={rec.student.id}
                academicYear={edit.academicYear.label}
                durationYears={edit.durationYears}
                yearOfStudy={rec.student.currentYearOfStudy}
                groups={edit.classGroups}
                hasFeePlan={edit.hasFeePlan}
                suggestion={renewal?.suggestion}
                suggestedTurmaId={renewal?.suggestedTurmaId}
              />
            </Card>
          )}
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
          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold">Estado da matrícula</h2>
              <Pill t={active ? "pass" : rec.student.status === "suspenso" ? "warn" : "neutral"}>{ENROLLMENT_LABEL[rec.student.status]}</Pill>
            </div>
            <div className="mt-4">
              <StatusForm studentId={rec.student.id} status={rec.student.status} />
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
