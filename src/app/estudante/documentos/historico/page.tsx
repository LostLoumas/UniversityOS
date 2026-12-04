import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getAcademicProgress, getPublishedGrades, getStudentProfile } from "@/lib/dal/student";
import { PrintButton } from "@/components/print-button";
import { formatGrade } from "@/components/ui";
import { formatDate, formatDateTime, ordinalYear } from "@/lib/locale";
import { resultLabel } from "@/lib/grading";

export const metadata = { title: "Histórico académico" };

export default async function TranscriptPage() {
  const viewer = await requireRole("student");
  const [profile, grades, progress] = await Promise.all([
    getStudentProfile(viewer),
    getPublishedGrades(viewer),
    getAcademicProgress(viewer),
  ]);
  const ordered = [...grades].sort(
    (a, b) =>
      a.academicYearStart.localeCompare(b.academicYearStart) ||
      a.semesterNumber - b.semesterNumber ||
      a.disciplineCode.localeCompare(b.disciplineCode),
  );

  return (
    <>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/estudante/documentos" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" /> Documentos
        </Link>
        <PrintButton className="btn btn-primary">
          <Download className="size-4" /> Descarregar PDF
        </PrintButton>
      </div>

      <article className="card rise mx-auto max-w-3xl p-6 md:p-12">
        <header className="border-b border-line pb-6 text-center">
          <p className="font-display text-[26px] font-medium">{profile.institution.name}</p>
          <p className="mt-1 text-[13px] text-ink-3">{profile.faculty}</p>
          <p className="eyebrow mt-6">Histórico académico</p>
          <p className="mt-1 text-[12px] text-ink-3">Documento informativo, sem valor de certidão</p>
        </header>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 py-6 text-[14px] sm:grid-cols-3">
          <Item label="Nome" value={profile.user.fullName} />
          <Item label="N.º de estudante" value={<span className="font-mono">{profile.studentNumber}</span>} />
          <Item label="BI" value={<span className="font-mono">{profile.user.biNumber ?? "—"}</span>} />
          <Item label="Curso" value={`${profile.degree} em ${profile.course}`} />
          <Item label="Ano de ingresso" value={profile.admissionYear} />
          <Item label="Data de nascimento" value={profile.user.birthDate ? formatDate(profile.user.birthDate) : "—"} />
        </dl>

        <div className="overflow-x-auto">
          <table className="table-academic min-w-[520px] border-t border-line">
            <thead>
              <tr>
                <th>Ano lectivo</th>
                <th>Código</th>
                <th>Disciplina</th>
                <th className="text-right">Créd.</th>
                <th className="text-right">Nota</th>
                <th>Resultado</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((g) => (
                <tr key={g.offeringId}>
                  <td className="text-[13px] whitespace-nowrap text-ink-2">
                    {g.academicYear} · {g.semesterNumber}.º S · {ordinalYear(g.yearOfStudy)}
                  </td>
                  <td className="font-mono text-[13px]">{g.disciplineCode}</td>
                  <td>{g.discipline}</td>
                  <td className="text-right tabular">{g.credits}</td>
                  <td className="text-right font-mono font-medium">{g.final === null ? "—" : formatGrade(g.final)}</td>
                  <td className="text-[13px]">{resultLabel(g.result, g.excludedForAbsence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-4 border-t border-line pt-5 text-[14px]">
          <Item label="Créditos obtidos" value={`${progress.earnedCredits} de ${progress.totalCredits}`} />
          <Item label="Disciplinas aprovadas" value={progress.passedCount} />
          <Item
            label="Média ponderada"
            value={progress.average === null ? "—" : `${progress.average.toFixed(2).replace(".", ",")} valores`}
          />
        </div>
        <p className="mt-10 text-[11px] text-ink-3">
          Inclui apenas resultados de pautas publicadas. Gerado em {formatDateTime(new Date())}, hora de Luanda. Para uma
          certidão oficial, peça o certificado de notas à secretaria.
        </p>
      </article>
    </>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">{value}</dd>
    </div>
  );
}
