import { formatDate, WEEKDAYS } from "@/lib/locale";

export type PrintLesson = { id: string; weekday: number; startsAt: string; endsAt: string; title: string; lines: string[] };
export type PrintExam = { id: string; date: string; time: string; title: string; kind: string; room: string | null };

/**
 * A weekly timetable laid out for paper: one column per teaching day, then the
 * tests and exams. Hidden on screen; when the page is printed only this block
 * comes out (see `.print-focus` in globals.css). Put `print:hidden` on the
 * screen layout around it so it doesn't push the paper onto extra pages.
 */
export function PrintableTimetable({
  institution,
  title,
  subtitle,
  lessons,
  exams,
  examsTitle = "Provas marcadas",
  footnote,
}: {
  institution: string;
  title: string;
  subtitle: string;
  lessons: PrintLesson[];
  exams: PrintExam[];
  examsTitle?: string;
  footnote?: string;
}) {
  const days = [1, 2, 3, 4, 5, 6].filter((d) => d <= 5 || lessons.some((l) => l.weekday === d));
  return (
    <section className="print-focus hidden text-[11px] leading-snug text-black print:block">
      <header className="mb-4 flex items-end justify-between gap-6 border-b border-black pb-2">
        <div>
          <p className="text-[10px] tracking-[0.12em] uppercase">{institution}</p>
          <h1 className="font-display text-[20px] font-medium">{title}</h1>
          <p>{subtitle}</p>
        </div>
        <p className="shrink-0 text-right text-[10px]">
          Hora de Luanda
          <br />
          Impresso a {formatDate(new Date())}
        </p>
      </header>

      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            {days.map((d) => (
              <th key={d} className="border border-black/60 px-1.5 py-1 text-left font-semibold">
                {WEEKDAYS[d]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {days.map((d) => {
              const list = lessons.filter((l) => l.weekday === d);
              return (
                <td key={d} className="border border-black/60 px-1.5 py-1 align-top">
                  {list.length === 0 ? (
                    <span className="text-black/50">—</span>
                  ) : (
                    list.map((l) => (
                      <div key={l.id} className="mb-1.5 break-inside-avoid border-b border-black/20 pb-1.5 last:mb-0 last:border-0 last:pb-0">
                        <p className="font-mono tabular">
                          {l.startsAt}–{l.endsAt}
                        </p>
                        <p className="font-semibold">{l.title}</p>
                        {l.lines.map((line, i) => (
                          <p key={i}>{line}</p>
                        ))}
                      </div>
                    ))
                  )}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>

      {exams.length > 0 && (
        <>
          <h2 className="mt-5 mb-1.5 text-[13px] font-semibold">{examsTitle}</h2>
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-left">
                <th className="border-b border-black py-1 pr-2 font-semibold">Data</th>
                <th className="border-b border-black py-1 pr-2 font-semibold">Hora</th>
                <th className="border-b border-black py-1 pr-2 font-semibold">Disciplina</th>
                <th className="border-b border-black py-1 pr-2 font-semibold">Prova</th>
                <th className="border-b border-black py-1 font-semibold">Sala</th>
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} className="break-inside-avoid">
                  <td className="border-b border-black/20 py-1 pr-2 font-mono tabular">{e.date}</td>
                  <td className="border-b border-black/20 py-1 pr-2 font-mono tabular">{e.time}</td>
                  <td className="border-b border-black/20 py-1 pr-2">{e.title}</td>
                  <td className="border-b border-black/20 py-1 pr-2">{e.kind}</td>
                  <td className="border-b border-black/20 py-1">{e.room ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {footnote && <p className="mt-4 text-[10px]">{footnote}</p>}
    </section>
  );
}
