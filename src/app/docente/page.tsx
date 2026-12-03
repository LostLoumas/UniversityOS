import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { listLecturerSheets } from "@/lib/dal/grade-workflow";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { SheetStatusPill } from "@/components/sheet-parts";
import { EPOCH_LABEL } from "@/lib/locale";

export const metadata = { title: "Pautas · Docente" };

export default async function LecturerHome() {
  const viewer = await requireRole("lecturer");
  const sheets = await listLecturerSheets(viewer);
  const todo = sheets.filter((s) => s.status === "rascunho" || s.status === "devolvida");
  const done = sheets.filter((s) => s.status !== "rascunho" && s.status !== "devolvida");

  return (
    <>
      <PageHeader
        eyebrow="Lançamento de notas"
        title={`Olá, ${viewer.fullName.split(" ")[0]}`}
        description="Lance as notas, submeta a pauta e acompanhe a validação pela área académica."
      />
      <Section title="Por lançar ou corrigir" sheets={todo} empty="Não tem pautas por lançar." />
      <Section title="Submetidas" sheets={done} empty="Ainda não submeteu pautas." />
    </>
  );
}

function Section({
  title,
  sheets,
  empty,
}: {
  title: string;
  sheets: Awaited<ReturnType<typeof listLecturerSheets>>;
  empty: string;
}) {
  return (
    <section className="mb-8">
      <p className="eyebrow mb-2 px-1">{title}</p>
      <Card>
        {sheets.length === 0 ? (
          <EmptyState title={empty} />
        ) : (
          <ul className="divide-y divide-line">
            {sheets.map((s) => (
              <li key={s.sheetId}>
                <Link
                  href={`/docente/pautas/${s.sheetId}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-canvas/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{s.discipline}</p>
                    <p className="text-[12px] text-ink-3">
                      Turma {s.classCode} · {s.semester} · {EPOCH_LABEL[s.epoch]}
                    </p>
                    {s.status === "devolvida" && s.returnReason && (
                      <p className="mt-1 text-[13px] text-fail">Motivo da devolução: {s.returnReason}</p>
                    )}
                  </div>
                  <SheetStatusPill status={s.status} />
                  <ChevronRight className="size-4 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
