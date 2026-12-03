import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { listPublishedPautas } from "@/lib/dal/student";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { EPOCH_LABEL, formatDate } from "@/lib/locale";

export const metadata = { title: "Pautas" };

export default async function PautasPage() {
  const viewer = await requireRole("student");
  const pautas = await listPublishedPautas(viewer);

  const byYear = new Map<string, typeof pautas>();
  for (const p of pautas) {
    const k = `${p.academicYear} · ${p.semester}`;
    byYear.set(k, [...(byYear.get(k) ?? []), p]);
  }

  return (
    <>
      <PageHeader
        eyebrow="Notas e pautas"
        title="Pautas publicadas"
        description="Pautas oficiais das disciplinas em que está inscrito(a), depois de validadas pela área académica."
      />
      {pautas.length === 0 ? (
        <Card>
          <EmptyState title="Ainda não há pautas publicadas" />
        </Card>
      ) : (
        <div className="space-y-6">
          {[...byYear.entries()].map(([period, list]) => (
            <section key={period}>
              <p className="eyebrow mb-2 px-1">{period}</p>
              <Card>
                <ul className="divide-y divide-line">
                  {list.map((p) => (
                    <li key={p.sheetId}>
                      <Link
                        href={`/estudante/pautas/${p.sheetId}`}
                        className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-canvas/60"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-ink">{p.discipline}</p>
                          <p className="text-[12px] text-ink-3">
                            <span className="font-mono">{p.code}</span> · Turma {p.classCode} ·{" "}
                            {p.publishedAt ? `publicada a ${formatDate(p.publishedAt)}` : ""}
                          </p>
                        </div>
                        <Pill t={p.epoch === "normal" ? "neutral" : "warn"}>{EPOCH_LABEL[p.epoch]}</Pill>
                        <ChevronRight className="size-4 text-ink-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
