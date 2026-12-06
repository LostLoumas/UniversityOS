import Link from "next/link";
import { Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import {
  getAcademicProgress,
  getCourseRules,
  getCurrentSemesterOverview,
  getPublishedGrades,
  getStudentProfile,
  type PublishedGrade,
} from "@/lib/dal/student";
import { GradesTable, RulesNote, type GradeRow } from "@/components/grades-table";
import { Card, CardHeader, EmptyState, GradeValue, PageHeader, Pill, ResultPill, Segmented } from "@/components/ui";
import { EPOCH_LABEL, formatDate, formatDateTime, formatKz, ordinalYear } from "@/lib/locale";
import { getMyResits } from "@/lib/dal/recurso-fees";
import { RECURSO_FEE_STATE_LABEL, type RecursoFeeState } from "@/lib/recurso-fee";
import { withdrawFromResitAction } from "@/app/actions/grades";
import { ActionForm } from "@/components/action-form";
import type { Tone } from "@/components/ui";
import { isPassing } from "@/lib/grading";

export const metadata = { title: "Notas" };

const VIEWS = [
  { key: "semestre", label: "Este semestre", href: "/estudante/notas" },
  { key: "historico", label: "Histórico", href: "/estudante/notas?vista=historico" },
  { key: "progressao", label: "Progressão", href: "/estudante/notas?vista=progressao" },
];

export default async function NotasPage({ searchParams }: PageProps<"/estudante/notas">) {
  const viewer = await requireRole("student");
  const { vista } = await searchParams;
  const view = vista === "historico" || vista === "progressao" ? vista : "semestre";
  const [profile, rules] = await Promise.all([getStudentProfile(viewer), getCourseRules(viewer)]);

  return (
    <>
      <PageHeader
        eyebrow="Notas e pautas"
        title="As minhas notas"
        description="Apenas notas de pautas validadas e publicadas pela área académica."
        actions={
          <Link href="/estudante/documentos/historico" className="btn btn-quiet">
            <Download className="size-4" />
            <span className="hidden sm:inline">Histórico académico</span>
            <span className="sm:hidden">Histórico</span>
          </Link>
        }
      />
      <Segmented items={VIEWS} active={view} />

      {view === "semestre" && <MyResits viewer={viewer} />}
      {view === "semestre" && <CurrentSemester viewer={viewer} rules={rules} period={profile.period} />}
      {view === "historico" && <History viewer={viewer} rules={rules} />}
      {view === "progressao" && <Progress viewer={viewer} durationYears={profile.durationYears} />}
    </>
  );
}

type V = Awaited<ReturnType<typeof requireRole>>;
type Rules = Awaited<ReturnType<typeof getCourseRules>>;

async function CurrentSemester({
  viewer,
  rules,
  period,
}: {
  viewer: V;
  rules: Rules;
  period: Awaited<ReturnType<typeof getStudentProfile>>["period"];
}) {
  const overview = await getCurrentSemesterOverview(viewer);
  const rows: GradeRow[] = overview.map((d) => ({
    key: d.offeringId,
    discipline: d.discipline,
    code: d.code,
    continuous: d.grade?.continuous ?? null,
    exam: d.grade?.exam ?? null,
    examAbsent: d.grade?.examAbsent,
    final: d.grade?.final ?? null,
    result: d.grade?.result ?? "pendente",
    excludedForAbsence: d.grade?.excludedForAbsence,
    pending: !d.grade,
  }));
  const published = rows.filter((r) => !r.pending).length;
  return (
    <>
      <Card>
        <CardHeader
          title={period ? `${period.semester} · ${period.academicYear}` : "Semestre actual"}
          subtitle={`${published} de ${rows.length} pautas publicadas`}
        />
        {rows.length ? <GradesTable rows={rows} rules={rules} /> : <EmptyState title="Sem disciplinas inscritas" />}
      </Card>
      <RulesNote rules={rules} />
    </>
  );
}

const FEE_TONE: Record<RecursoFeeState, Tone> = { paga: "pass", por_pagar: "warn", em_atraso: "fail", anulada: "neutral", isenta: "rio" };

/** The recursos and épocas especiais the student was charged for, while their pauta isn't published: the fee, and withdrawing. */
async function MyResits({ viewer }: { viewer: V }) {
  const recursos = await getMyResits(viewer);
  if (!recursos.length) return null;
  const epochs = new Set(recursos.map((r) => r.epoch));
  return (
    <Card className="mb-4">
      <CardHeader
        title={epochs.size > 1 ? "Recurso e época especial" : epochs.has("recurso") ? "Exames de recurso" : "Exames da época especial"}
        subtitle="Pague a taxa na Tesouraria até à data indicada. Se não for fazer o exame, desista antes de ele começar: sai da pauta e a taxa por pagar é anulada."
      />
      <ul className="divide-y divide-line border-t border-line">
        {recursos.map((r) => (
          <li key={r.sheetId} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="min-w-0">
              <p className="font-medium">{r.discipline}</p>
              <p className="text-[12px] text-ink-3">
                {EPOCH_LABEL[r.epoch]} · Turma {r.classCode} · {r.examStart ? `Exame a ${formatDateTime(r.examStart)}` : "Data do exame por marcar"}
              </p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                <Pill t={r.withdrawnAt ? "neutral" : FEE_TONE[r.fee.state]}>{RECURSO_FEE_STATE_LABEL[r.fee.state]}</Pill>
                <span className="tabular">{formatKz(r.fee.amountCents)}</span>
                <span>
                  Referência <span className="font-mono text-[12px]">{r.fee.reference}</span>
                </span>
                {(r.fee.state === "por_pagar" || r.fee.state === "em_atraso") && <span>Pagar até {formatDate(r.fee.dueDate)}</span>}
                {r.fee.state === "isenta" && r.fee.exemption && <span>Isenção: {r.fee.exemption}</span>}
              </p>
            </div>
            <div className="text-[13px] sm:max-w-64 sm:text-right">
              {r.withdrawnAt ? (
                <p className="text-ink-2">
                  {r.withdrawnByStaff
                    ? r.epoch === "especial"
                      ? "A Secretaria retirou-o(a) da pauta a "
                      : "A Secretaria registou a sua desistência a "
                    : "Desistiu a "}
                  {formatDateTime(r.withdrawnAt)}.
                </p>
              ) : r.blocked ? (
                <p className="text-ink-3">Já não pode desistir: {r.blocked.charAt(0).toLowerCase() + r.blocked.slice(1)}</p>
              ) : (
                <ActionForm
                  action={withdrawFromResitAction.bind(null, r.sheetId)}
                  submitLabel="Desistir do exame"
                  pendingLabel="A desistir…"
                  variant="danger"
                  confirm={`Desistir do exame da ${EPOCH_LABEL[r.epoch].toLowerCase()} de ${r.discipline}? Sai da pauta; só a Secretaria o(a) pode voltar a admitir.${
                    r.fee.state === "paga" ? " A taxa já paga não é devolvida." : r.fee.state === "anulada" || r.fee.state === "isenta" ? "" : " A taxa por pagar é anulada."
                  }`}
                  footerClassName="sm:justify-end"
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function groupBySemester(grades: PublishedGrade[]) {
  const groups = new Map<string, { title: string; grades: PublishedGrade[] }>();
  for (const g of grades) {
    const key = `${g.academicYear}-${g.semesterNumber}`;
    const group = groups.get(key) ?? {
      title: `${g.academicYear} · ${g.semesterLabel} · ${ordinalYear(g.yearOfStudy)}`,
      grades: [],
    };
    group.grades.push(g);
    groups.set(key, group);
  }
  return [...groups.values()];
}

async function History({ viewer, rules }: { viewer: V; rules: Rules }) {
  const grades = await getPublishedGrades(viewer);
  if (!grades.length) {
    return (
      <Card>
        <EmptyState title="Ainda não há notas publicadas">
          As notas aparecem aqui depois de a pauta ser validada e publicada.
        </EmptyState>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {groupBySemester(grades).map((group) => {
        const passed = group.grades.filter((g) => isPassing(g.result) && g.final !== null);
        const credits = passed.reduce((s, g) => s + g.credits, 0);
        const avg = credits ? passed.reduce((s, g) => s + (g.final ?? 0) * g.credits, 0) / credits : null;
        return (
          <Card key={group.title}>
            <CardHeader
              title={group.title}
              subtitle={`${passed.length}/${group.grades.length} aprovadas · ${credits} créditos`}
              action={
                avg !== null && (
                  <span className="text-right">
                    <span className="block text-[11px] text-ink-3">Média</span>
                    <span className="font-display text-[22px] tabular">{avg.toFixed(1).replace(".", ",")}</span>
                  </span>
                )
              }
            />
            <GradesTable
              rules={rules}
              rows={group.grades.map((g) => ({
                key: g.offeringId,
                discipline: g.discipline,
                code: g.epoch === "normal" ? g.disciplineCode : `${g.disciplineCode} · ${EPOCH_LABEL[g.epoch]}`,
                continuous: g.continuous,
                exam: g.exam,
                examAbsent: g.examAbsent,
                final: g.final,
                result: g.result,
                excludedForAbsence: g.excludedForAbsence,
              }))}
            />
          </Card>
        );
      })}
    </div>
  );
}

async function Progress({ viewer, durationYears }: { viewer: V; durationYears: number }) {
  const p = await getAcademicProgress(viewer);
  const pct = p.totalCredits ? Math.round((p.earnedCredits / p.totalCredits) * 100) : 0;
  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <Card className="p-5 md:p-6">
        <p className="eyebrow">Créditos concluídos no plano curricular</p>
        <div className="mt-3 flex items-baseline gap-3">
          <span className="font-display text-[56px] leading-none tabular">{p.earnedCredits}</span>
          <span className="text-[15px] text-ink-3">de {p.totalCredits} créditos registados · {pct}%</span>
        </div>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-sunken">
          <div className="ruler-fill h-full rounded-full bg-rio" style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-8 space-y-3">
          {Array.from({ length: durationYears }, (_, i) => i + 1).map((year) => {
            const y = p.byYear.find(([n]) => n === year)?.[1];
            return (
              <div key={year} className="flex items-center gap-4">
                <span className="w-14 text-[13px] font-semibold text-ink-2">{ordinalYear(year)}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
                  {y && (
                    <div
                      className="ruler-fill h-full rounded-full bg-pass"
                      style={{ width: `${y.planned ? Math.min(100, (y.credits / y.planned) * 100) : 0}%` }}
                    />
                  )}
                </div>
                <span className="w-40 text-right text-[13px] text-ink-3 tabular">
                  {y ? `${y.passed} aprovadas${y.failed ? ` · ${y.failed} reprovadas` : ""}` : "Por frequentar"}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Disciplinas em atraso"
          subtitle="Reprovadas e por concluir. Inscreva-se em época de recurso ou no próximo ano."
        />
        {p.failed.length === 0 ? (
          <EmptyState title="Nenhuma disciplina em atraso" />
        ) : (
          <ul className="divide-y divide-line">
            {p.failed.map((g) => (
              <li key={g.offeringId} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{g.discipline}</p>
                  <p className="text-[12px] text-ink-3">
                    {g.academicYear} · {g.semesterLabel}
                  </p>
                </div>
                <GradeValue value={g.final} className="text-[17px] font-semibold" />
                <ResultPill result={g.result} excludedForAbsence={g.excludedForAbsence} />
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-line px-5 py-4 text-[13px] text-ink-2">
          <Pill t="pass">{p.passedCount} aprovadas</Pill>{" "}
          <Pill t={p.failedCount ? "fail" : "neutral"}>{p.failedCount} reprovadas</Pill>
        </div>
      </Card>
    </div>
  );
}
