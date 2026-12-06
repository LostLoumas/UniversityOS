import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, GradeValue, ResultPill } from "@/components/ui";
import { openResitAction } from "@/app/actions/grades";
import type { getResitOptions } from "@/lib/dal/grade-workflow";
import { EPOCH_LABEL, formatDateTime, formatKz, SHEET_STATUS_LABEL } from "@/lib/locale";
import { FormField } from "@/components/form-field";
import { RoomSelect, type RoomChoice } from "@/app/academico/horarios/fields";
import { ESPECIAL_NOTE_MAX, ESPECIAL_REASONS, ESPECIAL_REASON_KEYS } from "@/lib/especial";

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
export function ResitPanel({ sheetId, options, rooms }: { sheetId: string; options: Options; rooms: RoomChoice[] }) {
  const { recurso, especial, canSetExam } = options;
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
                confirm={`Abrir a pauta de recurso com ${recurso.admitted.length === 1 ? "1 estudante" : `${recurso.admitted.length} estudantes`}?${
                  recurso.feeCents ? ` A cada um é cobrada a taxa de recurso de ${formatKz(recurso.feeCents)}.` : ""
                } O docente e os estudantes são avisados.`}
                fieldLabels={EXAM_FIELD_LABELS}
                className="grid gap-3"
              >
                <ResitExam examAt={recurso.examAt} canSetExam={canSetExam} rooms={rooms} />
              </ActionForm>
              <p className="text-[12px] text-ink-3">
                {recurso.feeCents
                  ? `Taxa de recurso: ${formatKz(recurso.feeCents)} por estudante, paga na Tesouraria. Quem não for fazer o exame pode desistir no portal antes de ele começar, e a taxa é anulada.`
                  : "Sem taxa de recurso (definida em Definições, ou no plano de propinas do curso)."}
              </p>
            </>
          ) : (
            <p className="text-[14px] text-ink-2">Todos os estudantes tiveram aprovação ou dispensa: não há recurso.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title={EPOCH_LABEL.especial}
          subtitle="Para os estudantes que a Secretaria admite, cada um com o motivo: fica na pauta e no registo de actividade, e o estudante é informado. O docente não o vê."
        />
        <div className="grid gap-3 px-5 pb-5">
          {especial.sheet ? (
            <OpenedSheet sheet={especial.sheet} count={especial.admitted.length} />
          ) : especial.candidates.length ? (
            <ActionForm
              action={openResitAction.bind(null, sheetId, "especial")}
              submitLabel="Abrir pauta da época especial"
              pendingLabel="A abrir…"
              confirm={`Abrir a pauta da época especial com os estudantes escolhidos?${
                especial.feeCents ? ` A cada um é cobrada a taxa da época especial de ${formatKz(especial.feeCents)}.` : ""
              } O docente e os estudantes são avisados.`}
              fieldLabels={EXAM_FIELD_LABELS}
              className="grid gap-3"
            >
              <fieldset className="grid divide-y divide-line rounded-[12px] border border-line text-[14px]">
                <legend className="px-1 text-[13px] text-ink-3">Estudantes admitidos e o motivo de cada um</legend>
                {especial.candidates.map((r) => (
                  <div key={r.studentId} role="group" aria-label={r.name} className="grid gap-2 px-3 py-2.5">
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <span className="flex items-center gap-2">
                        <input type="checkbox" name="estudante" value={r.studentId} className="size-4 accent-rio" aria-label={`Admitir ${r.name}`} />
                        <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
                      </span>
                      <span className="flex items-center gap-2 text-[12px] text-ink-3">
                        {r.epoch !== "normal" && EPOCH_LABEL[r.epoch]}
                        <GradeValue value={r.final} className="text-[14px]" />
                        <ResultPill result={r.result} />
                      </span>
                    </label>
                    <ReasonFields name={r.name} suffix={`:${r.studentId}`} />
                  </div>
                ))}
              </fieldset>
              <p className="text-[12px] text-ink-3">
                O motivo e a observação só contam para os estudantes assinalados.{" "}
                {especial.feeCents
                  ? `Taxa da época especial: ${formatKz(especial.feeCents)} por estudante, paga na Tesouraria; quem não for fazer o exame pode desistir no portal antes de ele começar.`
                  : "Sem taxa da época especial."}
              </p>
              <ResitExam examAt={especial.examAt} canSetExam={canSetExam} rooms={rooms} />
            </ActionForm>
          ) : (
            <p className="text-[14px] text-ink-2">Todos os estudantes já tiveram aprovação.</p>
          )}
        </div>
      </Card>
    </div>
  );
}

const EXAM_FIELD_LABELS = { date: "Data do exame", time: "Hora", duration: "Duração", roomId: "Sala" };

/**
 * The resit's exam, set as the pauta opens: optional (it can be set later in
 * Horários), checked like any exam there, told to the admitted students with
 * their admission, and the fee falls due the day before it when that is
 * sooner than a week. Already set: said, not asked.
 */
function ResitExam({ examAt, canSetExam, rooms }: { examAt: Date | null; canSetExam: boolean; rooms: RoomChoice[] }) {
  if (examAt) return <p className="text-[13px] text-ink-2">Exame já marcado em Horários: {formatDateTime(examAt)}.</p>;
  if (!canSetExam) return <p className="text-[12px] text-ink-3">O exame é marcado em Horários, por quem gere os horários.</p>;
  return (
    <fieldset className="grid grid-cols-2 gap-3 rounded-[12px] border border-line p-3 sm:grid-cols-4 lg:grid-cols-2">
      <legend className="px-1 text-[13px] text-ink-3">Exame (pode marcá-lo depois, em Horários)</legend>
      <FormField label="Data do exame">
        <input name="date" type="date" className="field" />
      </FormField>
      <FormField label="Hora">
        <input name="time" type="time" defaultValue="09:00" className="field" />
      </FormField>
      <FormField label="Duração (min)">
        <input name="duration" type="number" min={30} max={300} step={15} defaultValue={120} className="field" />
      </FormField>
      <RoomSelect rooms={rooms} />
    </fieldset>
  );
}

/** The reason for one admission and a note (needed for "outro estatuto" and "outro motivo"). */
export function ReasonFields({ name, suffix = "" }: { name: string; suffix?: string }) {
  return (
    <div className="grid gap-2 pl-6 sm:grid-cols-[minmax(0,14rem)_1fr]">
      <select name={`motivo${suffix}`} defaultValue="" aria-label={`Motivo de ${name}`} className="field h-9 text-[13px]">
        <option value="" disabled>
          Motivo…
        </option>
        {ESPECIAL_REASON_KEYS.map((k) => (
          <option key={k} value={k}>
            {ESPECIAL_REASONS[k].label}
          </option>
        ))}
      </select>
      <input
        name={`nota${suffix}`}
        maxLength={ESPECIAL_NOTE_MAX}
        aria-label={`Observação sobre ${name}`}
        placeholder="Observação (obrigatória em “outro”)"
        className="field h-9 text-[13px]"
      />
    </div>
  );
}
