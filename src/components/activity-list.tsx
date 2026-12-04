import Link from "next/link";
import type { ActivityEntry } from "@/lib/dal/admin";
import { formatDateTime } from "@/lib/locale";

const DOT: Record<ActivityEntry["group"], string> = {
  acessos: "bg-ink-3",
  utilizadores: "bg-rio",
  estudantes: "bg-pass",
  pautas: "bg-warn",
  presencas: "border-2 border-pass bg-surface",
  documentos: "border-2 border-rio bg-surface",
  horarios: "border-2 border-ink bg-surface",
  estrutura: "bg-ink",
  tesouraria: "border-2 border-warn bg-surface",
  definicoes: "bg-fail",
};

/** A timeline of who did what. */
export function ActivityList({ entries }: { entries: ActivityEntry[] }) {
  return (
    <ol className="divide-y divide-line">
      {entries.map((e) => {
        const body = (
          <>
            <span aria-hidden className={`mt-2 size-1.5 shrink-0 rounded-full ${DOT[e.group]}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] text-ink">{e.summary}</span>
              <span className="block text-[12px] text-ink-3">
                {e.actor ?? "Sistema"} · {formatDateTime(e.at)}
              </span>
            </span>
          </>
        );
        return (
          <li key={e.id}>
            {e.href ? (
              <Link href={e.href} className="flex gap-3 px-5 py-3 transition-colors hover:bg-canvas/60">
                {body}
              </Link>
            ) : (
              <div className="flex gap-3 px-5 py-3">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
