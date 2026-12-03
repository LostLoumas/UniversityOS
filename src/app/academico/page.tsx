import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { listAllSheets } from "@/lib/dal/grade-workflow";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { SheetStatusPill } from "@/components/sheet-parts";
import { EPOCH_LABEL, formatDateTime } from "@/lib/locale";

export const metadata = { title: "Pautas · Área Académica" };

const QUEUES = [
  { key: "submetida", label: "Por validar" },
  { key: "validada", label: "Por publicar" },
  { key: "devolvida", label: "Devolvidas" },
  { key: "rascunho", label: "Em lançamento" },
  { key: "publicada", label: "Publicadas" },
] as const;
type Queue = (typeof QUEUES)[number]["key"];

export default async function AcademicHome({ searchParams }: PageProps<"/academico">) {
  const viewer = await requireRole("academic_admin", "institution_admin", "finance");
  if (viewer.role === "finance") {
    return (
      <Card>
        <EmptyState title="Portal da tesouraria em preparação">
          A gestão de pagamentos ainda não está disponível nesta versão.
        </EmptyState>
      </Card>
    );
  }
  const { estado } = await searchParams;
  const sheets = await listAllSheets(viewer);
  const queue: Queue = QUEUES.some((q) => q.key === estado) ? (estado as Queue) : "submetida";
  const count = (k: Queue) => sheets.filter((s) => s.status === k).length;
  const list = sheets.filter((s) => s.status === queue);

  return (
    <>
      <PageHeader
        eyebrow="Validação e publicação"
        title="Pautas"
        description="Valide as pautas submetidas pelos docentes e publique-as. Os estudantes só vêem pautas publicadas."
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {QUEUES.map((q) => (
          <Link
            key={q.key}
            href={`/academico?estado=${q.key}`}
            scroll={false}
            aria-current={queue === q.key ? "page" : undefined}
            className={`card rise px-4 py-3 transition-colors ${queue === q.key ? "ring-2 ring-rio/40" : "hover:bg-canvas/40"}`}
          >
            <p className="text-[12px] font-semibold text-ink-3">{q.label}</p>
            <p className="mt-1 text-[26px] font-semibold tabular">{count(q.key)}</p>
          </Link>
        ))}
      </div>

      <Card>
        {list.length === 0 ? (
          <EmptyState title="Nada nesta fila" />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((s) => (
              <li key={s.sheetId}>
                <Link
                  href={`/academico/pautas/${s.sheetId}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-canvas/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{s.discipline}</p>
                    <p className="text-[12px] text-ink-3">
                      {s.course} · Turma {s.classCode} · {EPOCH_LABEL[s.epoch]} · {s.lecturer ?? "Sem docente"}
                    </p>
                  </div>
                  {s.submittedAt && (
                    <span className="text-[12px] text-ink-3">Submetida a {formatDateTime(s.submittedAt)}</span>
                  )}
                  <SheetStatusPill status={s.status} />
                  <ChevronRight className="size-4 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
