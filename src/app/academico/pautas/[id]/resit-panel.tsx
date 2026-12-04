import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, GradeValue, ResultPill } from "@/components/ui";
import { openResitAction } from "@/app/actions/grades";
import type { getResitOptions } from "@/lib/dal/grade-workflow";
import { EPOCH_LABEL, SHEET_STATUS_LABEL } from "@/lib/locale";

type Options = NonNullable<Awaited<ReturnType<typeof getResitOptions>>>;
type Opened = { id: string; status: keyof typeof SHEET_STATUS_LABEL };

function OpenedSheet({ sheet, count }: { sheet: Opened; count: number }) {
  return (
    <p className="text-[14px] text-ink-2">
      Aberta com {count === 1 ? "1 estudante" : `${count} estudantes`} · {SHEET_STATUS_LABEL[sheet.status]}.{" "}
      <Link href={`/academico/pautas/${sheet.id}`} className="font-medium text-rio underline-offset-2 hover:underline">
        Ver a pauta
      </Link>
    </p>
  );
}

/**
 * After the época normal is published: open the recurso (everyone who failed
 * or missed the exam) and the época especial (the students the Secretaria admits).
 */
export function ResitPanel({ sheetId, options }: { sheetId: string; options: Options }) {
  const { recurso, especial } = options;
  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={EPOCH_LABEL.recurso} subtitle="Para quem reprovou ou faltou ao exame da época normal." />
        <div className="grid gap-3 px-5 pb-5">
          {recurso.sheet ? (
            <OpenedSheet sheet={recurso.sheet} count={recurso.admitted.length} />
          ) : recurso.admitted.length ? (
            <>
              <ul className="divide-y divide-line rounded-[12px] border border-line text-[14px]">
                {recurso.admitted.map((r) => (
                  <li key={r.studentId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span>
                      <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
                    </span>
                    <span className="flex items-center gap-2">
                      <GradeValue value={r.final} />
                      <ResultPill result={r.result} />
                    </span>
                  </li>
                ))}
              </ul>
              <ActionForm
                action={openResitAction.bind(null, sheetId, "recurso")}
                submitLabel="Abrir pauta de recurso"
                pendingLabel="A abrir…"
                confirm={`Abrir a pauta de recurso com ${recurso.admitted.length === 1 ? "1 estudante" : `${recurso.admitted.length} estudantes`}? O docente e os estudantes são avisados.`}
              />
            </>
          ) : (
            <p className="text-[14px] text-ink-2">Todos os estudantes tiveram aprovação ou dispensa: não há recurso.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title={EPOCH_LABEL.especial} subtitle="Para os estudantes que a Secretaria admite (por exemplo, trabalhadores-estudantes ou por doença)." />
        <div className="grid gap-3 px-5 pb-5">
          {especial.sheet ? (
            <OpenedSheet sheet={especial.sheet} count={especial.admitted.length} />
          ) : especial.candidates.length ? (
            <ActionForm
              action={openResitAction.bind(null, sheetId, "especial")}
              submitLabel="Abrir pauta da época especial"
              pendingLabel="A abrir…"
              confirm="Abrir a pauta da época especial com os estudantes escolhidos? O docente e os estudantes são avisados."
              className="grid gap-3"
            >
              <fieldset className="grid gap-1 rounded-[12px] border border-line p-2 text-[14px]">
                <legend className="px-1 text-[13px] text-ink-3">Estudantes admitidos</legend>
                {especial.candidates.map((r) => (
                  <label key={r.studentId} className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2 py-1.5 hover:bg-canvas">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" name="estudante" value={r.studentId} className="size-4 accent-rio" />
                      <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
                    </span>
                    <span className="flex items-center gap-2 text-[12px] text-ink-3">
                      {r.epoch !== "normal" && EPOCH_LABEL[r.epoch]}
                      <GradeValue value={r.final} className="text-[14px]" />
                      <ResultPill result={r.result} />
                    </span>
                  </label>
                ))}
              </fieldset>
            </ActionForm>
          ) : (
            <p className="text-[14px] text-ink-2">Todos os estudantes já tiveram aprovação.</p>
          )}
        </div>
      </Card>
    </div>
  );
}
