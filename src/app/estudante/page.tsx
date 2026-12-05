import Link from "next/link";
import { ArrowRight, CircleAlert } from "lucide-react";
import { requireRole } from "@/lib/auth";
import {
  getAcademicProgress,
  getCourseRules,
  getCurrentSemesterOverview,
  getFinance,
  getNotifications,
  getStudentProfile,
  getUpcomingExams,
} from "@/lib/dal/student";
import { GradeRuler } from "@/components/grade-ruler";
import { EXAM_KIND_LABEL } from "@/lib/timetable";
import { Card, CardHeader, GradeValue, PageHeader, Pill, ResultPill, TextLink } from "@/components/ui";
import {
  dateParts,
  daysUntil,
  ENROLLMENT_LABEL,
  formatDate,
  formatDateTime,
  formatKz,
  formatTime,
  ordinalYear,
  REGIME_LABEL,
  TIME_ZONE,
} from "@/lib/locale";

export const metadata = { title: "Início" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", timeZone: TIME_ZONE }).format(new Date()));
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

export default async function StudentDashboard() {
  const viewer = await requireRole("student");
  const [profile, progress, finance, exams, notifications, semester, rules] = await Promise.all([
    getStudentProfile(viewer),
    getAcademicProgress(viewer),
    getFinance(viewer),
    getUpcomingExams(viewer, 4),
    getNotifications(viewer, 4),
    getCurrentSemesterOverview(viewer),
    getCourseRules(viewer),
  ]);
  const firstName = profile.user.fullName.split(" ")[0];
  const enrolled = profile.status === "matriculado" || profile.status === "inscrito";

  return (
    <>
      <PageHeader
        eyebrow={profile.period ? `Ano lectivo ${profile.period.academicYear} · ${profile.period.semester}` : undefined}
        title={
          <>
            {greeting()}, <span className="italic">{firstName}</span>
          </>
        }
        description={`${profile.degree} em ${profile.course} · ${profile.faculty}`}
      />

      {/* Identity strip */}
      <Card className="mb-4 grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="N.º de estudante" value={<span className="font-mono">{profile.studentNumber}</span>} />
        <Field label="Ano curricular" value={ordinalYear(profile.yearOfStudy)} />
        <Field label="Semestre" value={profile.period?.semester ?? "—"} />
        <Field label="Turma" value={<span className="font-mono">{profile.classCode ?? "—"}</span>} />
        <Field label="Regime" value={REGIME_LABEL[profile.regime]} />
        <Field
          label="Matrícula"
          value={<Pill t={enrolled ? "pass" : "warn"}>{ENROLLMENT_LABEL[profile.status]}</Pill>}
        />
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* Signature: média on the grade ruler */}
        <Card className="p-5 md:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow">Média ponderada</p>
            <TextLink href="/estudante/notas?vista=progressao">Progressão</TextLink>
          </div>
          <div className="mt-3 flex items-end gap-4">
            <p className="font-display text-[72px] leading-[0.9] font-normal tracking-[-0.03em] text-ink tabular md:text-[84px]">
              {progress.average === null ? "—" : progress.average.toFixed(1).replace(".", ",")}
            </p>
            <p className="mb-2 text-[14px] text-ink-3">
              em {rules.scaleMax}
              <br />
              valores
            </p>
          </div>
          <GradeRuler
            value={progress.average === null ? null : Math.round(progress.average * 10) / 10}
            passMark={rules.passMark}
            scaleMax={rules.scaleMax}
            size="lg"
            className="mt-5"
          />
          <div className="mt-6 grid grid-cols-3 gap-4 border-t border-line pt-5">
            <MiniStat label="Créditos" value={`${progress.earnedCredits}/${progress.totalCredits}`} />
            <MiniStat label="Aprovadas" value={progress.passedCount} tone="pass" />
            <MiniStat label="Em atraso" value={progress.failedCount} tone={progress.failedCount ? "fail" : undefined} />
          </div>
        </Card>

        {/* Propinas */}
        <Card className="flex flex-col p-5 md:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow">Propinas por pagar</p>
            <TextLink href="/estudante/propinas">Ver conta</TextLink>
          </div>
          <p className="mt-3 text-[34px] font-semibold tracking-tight text-ink tabular">
            {formatKz(finance.outstandingTotal)}
          </p>
          {finance.overdueTotal > 0 ? (
            <p className="mt-2 flex items-start gap-2 rounded-xl bg-fail-soft px-3 py-2 text-[13px] font-medium text-fail">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {formatKz(finance.overdueTotal)} com prazo ultrapassado
            </p>
          ) : (
            <p className="mt-2 text-[13px] text-ink-3">Sem valores em atraso.</p>
          )}
          {finance.nextDue && (
            <div className="mt-auto flex items-center justify-between border-t border-line pt-4 text-[14px]">
              <span className="text-ink-2">
                Próximo prazo
                <span className="block text-[12px] text-ink-3">{finance.nextDue.description}</span>
              </span>
              <span className="text-right">
                <span className="font-semibold tabular">{formatDate(finance.nextDue.dueDate)}</span>
                <span className="block text-[12px] text-ink-3">
                  {finance.nextDue.daysToDue === 0 ? "hoje" : `em ${finance.nextDue.daysToDue} dias`}
                </span>
              </span>
            </div>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* Current semester */}
        <Card>
          <CardHeader
            title="Este semestre"
            subtitle="Só aparecem notas de pautas publicadas."
            action={<TextLink href="/estudante/notas">Todas as notas</TextLink>}
          />
          <ul className="divide-y divide-line">
            {semester.map((d) => (
              <li key={d.offeringId} className="flex items-center gap-4 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium text-ink">{d.discipline}</p>
                  <p className="font-mono text-[12px] text-ink-3">{d.code}</p>
                </div>
                {d.grade ? (
                  <>
                    <GradeRuler value={d.grade.final} passMark={rules.passMark} className="hidden w-28 sm:block" />
                    <GradeValue value={d.grade.final} className="w-8 text-right text-[18px] font-medium" />
                    <ResultPill result={d.grade.result} excludedForAbsence={d.grade.excludedForAbsence} />
                  </>
                ) : (
                  <span className="text-[13px] text-ink-3">A aguardar publicação</span>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <div className="grid content-start gap-4">
          <Card>
            <CardHeader title="Próximas provas" action={<TextLink href="/estudante/horario">Horário</TextLink>} />
            {exams.length === 0 ? (
              <p className="px-5 pb-5 text-[14px] text-ink-3">Sem provas marcadas.</p>
            ) : (
              <ul className="space-y-1 px-3 pb-3">
                {exams.map((e) => {
                  const p = dateParts(e.startsAt);
                  const days = daysUntil(e.startsAt);
                  return (
                    <li key={e.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                      <div className="grid w-12 shrink-0 place-items-center rounded-xl border border-line py-1.5 text-center">
                        <span className="text-[18px] leading-none font-semibold tabular">{p.day}</span>
                        <span className="mt-0.5 text-[11px] font-semibold text-ink-3 uppercase">{p.month}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-medium">{e.discipline}</p>
                        <p className="text-[12px] text-ink-3">
                          {EXAM_KIND_LABEL[e.kind]} · {formatTime(e.startsAt)}
                          {e.room && ` · ${e.room}`}
                        </p>
                        {e.clashesWith.length > 0 && <p className="text-[12px] font-semibold text-warn">À mesma hora que {e.clashesWith.join(" e ")}</p>}
                      </div>
                      {days <= 14 && <Pill t="warn">{days <= 0 ? "Hoje" : days === 1 ? "Amanhã" : `${days} dias`}</Pill>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Notificações" action={<TextLink href="/estudante/notificacoes">Ver todas</TextLink>} />
            <ul className="px-3 pb-3">
              {notifications.map((n) => (
                <li key={n.id}>
                  <Link href={n.href ?? "/estudante/notificacoes"} className="group flex gap-3 rounded-xl px-2 py-2.5 hover:bg-sunken">
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-rio"}`}
                      aria-label={n.readAt ? undefined : "Não lida"}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-medium text-ink">{n.title}</span>
                      <span className="block text-[12px] text-ink-3">{formatDateTime(n.createdAt)}</span>
                    </span>
                    <ArrowRight className="mt-1 size-4 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="eyebrow">{label}</p>
      <p className="mt-1 truncate text-[14px] font-medium text-ink">{value}</p>
    </div>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "pass" | "fail" }) {
  return (
    <div>
      <p className="text-[12px] text-ink-3">{label}</p>
      <p
        className={`mt-0.5 text-[20px] font-semibold tabular ${
          tone === "pass" ? "text-pass" : tone === "fail" ? "text-fail" : "text-ink"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
