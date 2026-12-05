import Link from "next/link";
import { Download } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { getAttendanceOverview, getOfferingAttendance, overviewFilters, overviewQuery } from "@/lib/dal/attendance";
import { Card, CardHeader, EmptyState, PageHeader, Pill, Segmented, Stat } from "@/components/ui";
import { CountsLine, RateBar, RateFigure, StandingPill } from "@/components/attendance-parts";
import { LessonsTable } from "@/components/attendance-tables";
import { allowanceText, formatRate } from "@/lib/attendance";
import { formatDate } from "@/lib/locale";
import { can } from "@/lib/permissions";

export const metadata = { title: "Presenças · Área Académica" };

const SHOWN = 300;

export default async function AcademicAttendancePage({ searchParams }: PageProps<"/academico/presencas">) {
  const viewer = await requirePermission("presencas.consultar", "presencas.gerir");
  const filters = overviewFilters(await searchParams);
  const data = await getAttendanceOverview(viewer, filters);
  const { policy, options, stats, rows } = data;
  const f = data.filters;
  const offering = f.offeringId ? await getOfferingAttendance(viewer, f.offeringId) : null;
  const mayOpenStudent = can(viewer, "estudantes.registar");

  return (
    <>
      <PageHeader
        eyebrow={data.semester ?? "Presenças"}
        title="Presenças"
        description={`Assiduidade por estudante e disciplina, contando só aulas submetidas pelos docentes. Mínimo para exame: ${policy.minPercent}%; aviso abaixo de ${policy.warningPercent}%.`}
        actions={
          <>
            <Link href="/academico/presencas/admissoes" className="btn btn-quiet">
              Admissões a exame
            </Link>
            <Link href="/academico/presencas/justificacoes" className="btn btn-quiet">
              Justificações{stats.pendingJustifications > 0 && <span className="rounded-full bg-warn px-1.5 text-[12px] text-white tabular">{stats.pendingJustifications}</span>}
            </Link>
            {rows.length > 0 && (
              <a href={`/academico/presencas/csv${overviewQuery(f)}`} className="btn btn-quiet" download>
                <Download size={16} /> Exportar (CSV)
              </a>
            )}
          </>
        }
      />

      <Card className="mb-4">
        <form className="grid gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-6" role="search" aria-label="Filtrar presenças">
          <label className="lg:col-span-2">
            <span className="mb-1 block text-[12px] font-semibold text-ink-2">Estudante</span>
            <input name="q" defaultValue={f.q} placeholder="Nome ou n.º de estudante" className="field" />
          </label>
          <Select name="faculdade" label="Faculdade" value={f.facultyId} options={options.faculties} all="Todas" />
          <Select name="curso" label="Curso" value={f.courseId} options={options.courses} all="Todos" />
          <Select name="turma" label="Turma" value={f.classGroupId} options={options.classGroups} all="Todas" />
          <Select name="disciplina" label="Disciplina" value={f.offeringId} options={options.offerings} all="Todas" />
          {f.risk !== "todos" && <input type="hidden" name="risco" value={f.risk} />}
          <div className="flex items-end gap-2 lg:col-span-6">
            <button className="btn btn-primary">Filtrar</button>
            <Link href="/academico/presencas" className="btn btn-quiet">
              Limpar
            </Link>
          </div>
        </form>
      </Card>

      <Card className="mb-4">
        <div className="grid gap-6 px-5 py-5 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Estudantes" value={stats.students} hint={`${stats.offerings} ${stats.offerings === 1 ? "disciplina" : "disciplinas"}`} />
          <Stat label="Aulas submetidas" value={stats.lessons} hint={stats.drafts ? `${stats.drafts} em rascunho` : undefined} />
          <Stat label="Taxa de faltas" value={stats.absenceRate === null ? "—" : formatRate(stats.absenceRate)} hint="Faltas que contam, sobre aulas" />
          <Stat label="Abaixo do mínimo" value={<span className={stats.belowMinimum ? "text-fail" : ""}>{stats.belowMinimum}</span>} hint="Estudante × disciplina" />
          <Stat label="Perto do limite" value={<span className={stats.warning ? "text-warn" : ""}>{stats.warning}</span>} hint={`Entre ${policy.minPercent}% e ${policy.warningPercent}%`} />
        </div>
      </Card>

      <Segmented
        active={f.risk}
        items={[
          { key: "todos", label: "Todos", href: `/academico/presencas${overviewQuery(f, { risco: undefined })}` },
          { key: "risco", label: "Em risco", href: `/academico/presencas${overviewQuery({ ...f, risk: "risco" })}` },
          { key: "limite", label: "Abaixo do mínimo", href: `/academico/presencas${overviewQuery({ ...f, risk: "limite" })}` },
        ]}
      />

      <Card className="mb-4">
        {rows.length === 0 ? (
          <EmptyState title={f.risk === "todos" ? "Sem estudantes para estes filtros" : "Ninguém em risco"}>
            {f.risk !== "todos" && "Nenhum estudante destes filtros está abaixo do aviso."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-academic min-w-[760px]">
              <thead>
                <tr>
                  <th>Estudante</th>
                  <th>Disciplina</th>
                  <th className="w-[120px]" aria-label="Assiduidade" />
                  <th className="text-right">Assiduidade</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, SHOWN).map((r) => (
                  <tr key={`${r.offeringId}:${r.studentId}`}>
                    <td>
                      {mayOpenStudent ? (
                        <Link href={`/academico/estudantes/${r.studentId}`} className="font-medium whitespace-nowrap hover:text-rio">
                          {r.fullName}
                        </Link>
                      ) : (
                        <span className="font-medium whitespace-nowrap">{r.fullName}</span>
                      )}
                      <span className="block font-mono text-[12px] text-ink-3">{r.studentNumber}</span>
                    </td>
                    <td>
                      <Link href={`/academico/presencas${overviewQuery(f, { disciplina: r.offeringId })}`} className="text-[14px] hover:text-rio">
                        {r.discipline}
                      </Link>
                      <span className="block text-[12px] text-ink-3">
                        Turma {r.classCode} · {r.lecturerName ?? "sem docente"}
                      </span>
                      <CountsLine summary={r.summary} className="mt-0.5" />
                      {r.allowance && r.summary.standing !== "regular" && (
                        <span className={`block text-[12px] ${r.allowance.left < 0 ? "text-fail" : "text-ink-2"}`}>
                          {allowanceText(r.allowance, r.summary.standing)} {r.allowance.planned} aulas previstas até {formatDate(r.allowance.until)}.
                        </span>
                      )}
                    </td>
                    <td>
                      <RateBar rate={r.summary.rate} minPercent={policy.minPercent} warningPercent={policy.warningPercent} />
                    </td>
                    <td className="text-right">
                      <RateFigure rate={r.summary.rate} standing={r.summary.standing} />
                    </td>
                    <td>
                      <span className="flex flex-wrap gap-1.5">
                        <StandingPill standing={r.summary.standing} lessons={r.summary.total} />
                        {r.admitted && <Pill t="rio">Admitido ao exame</Pill>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > SHOWN && (
              <p className="px-5 py-3 text-[13px] text-ink-3">
                Mostram-se {SHOWN} de {rows.length}, os de pior assiduidade primeiro. Filtre, ou exporte a lista completa.
              </p>
            )}
          </div>
        )}
      </Card>

      {offering && (
        <Card>
          <CardHeader
            title={`Aulas de ${offering.offering.discipline} · ${offering.offering.classCode}`}
            subtitle={`Docente: ${offering.offering.lecturerName ?? "—"}. Só aulas submetidas; abra uma para ver a folha${offering.access === "secretaria" ? " ou corrigir uma presença" : ""}.`}
          />
          <LessonsTable lessons={offering.sessions} hrefBase="/academico/presencas/aulas" empty="O docente ainda não submeteu aulas desta disciplina." />
        </Card>
      )}
    </>
  );
}

function Select({
  name,
  label,
  value,
  options,
  all,
}: {
  name: string;
  label: string;
  value?: string;
  options: { id: string; label: string }[];
  all: string;
}) {
  return (
    <label>
      <span className="mb-1 block text-[12px] font-semibold text-ink-2">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field">
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
