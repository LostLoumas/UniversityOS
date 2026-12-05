import { cancelLessonAction, restoreLessonAction } from "@/app/actions/calendar";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Pill } from "@/components/ui";
import { addDays } from "@/lib/attendance";
import { BREAK_KIND_LABEL, breakDates, type BreakKind } from "@/lib/calendar";
import { formatDate, WEEKDAYS } from "@/lib/locale";
import { weekdayOfDate } from "@/lib/timetable";

/**
 * The lesson calendar's shared pieces: the form that cancels a weekly lesson
 * on one date, the list of cancelled lessons, and the list of days without
 * lessons. Used by the Secretaria's calendar and the docente's timetable.
 */

export const CANCEL_LABELS = { slotId: "Aula", date: "Data", reason: "Motivo" };

const day = (date: string) => `${WEEKDAYS[weekdayOfDate(date)]}, ${formatDate(date)}`;

type SlotChoice = { id: string; label: string; classCode?: string };

/** Pick a weekly lesson, the date it won't happen and why; the students are told. */
export function CancelLessonForm({ slots, back, formKey, today }: { slots: SlotChoice[]; back: string; formKey: number; today: string }) {
  const groups = [...new Set(slots.map((x) => x.classCode ?? ""))];
  return (
    // Keyed so the form empties once a lesson is cancelled.
    <ActionForm
      key={formKey}
      action={cancelLessonAction.bind(null, back)}
      submitLabel="Cancelar a aula e avisar"
      pendingLabel="A cancelar…"
      variant="danger"
      fieldLabels={CANCEL_LABELS}
      className="grid grid-cols-2 gap-4 px-5 pb-5"
      footerClassName="col-span-2"
    >
      <FormField label="Aula" className="col-span-2">
        <select name="slotId" required defaultValue="" className="field">
          <option value="" disabled>
            Escolha…
          </option>
          {groups.map((g) =>
            g ? (
              <optgroup key={g} label={`Turma ${g}`}>
                {slots
                  .filter((x) => x.classCode === g)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
              </optgroup>
            ) : (
              slots.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))
            ),
          )}
        </select>
      </FormField>
      <FormField label="Data" hint="Num dia dessa aula, de hoje em diante ou das últimas duas semanas." className="col-span-2 sm:col-span-1">
        <input name="date" type="date" required min={addDays(today, -14)} className="field" />
      </FormField>
      <FormField label="Motivo" hint="Os estudantes lêem-no no aviso." className="col-span-2">
        <input name="reason" required minLength={5} maxLength={200} placeholder="Ex.: o docente participa num júri de mestrado" className="field" />
      </FormField>
    </ActionForm>
  );
}

type Cancelled = {
  id: string;
  onDate: string;
  startsAt: string;
  endsAt: string;
  discipline: string;
  classCode: string;
  reason: string;
  by: string | null;
  byLecturer: boolean;
};

/** Cancelled lessons, soonest first; those from today on can be put back. */
export function CancelledLessons({ items, back, today, showClass = true }: { items: Cancelled[]; back: string; today: string; showClass?: boolean }) {
  return (
    <ul className="divide-y divide-line border-t border-line">
      {items.map((c) => (
        <li key={c.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{day(c.onDate)}</p>
            <p className="text-[13px] text-ink-2">
              <span className="font-mono whitespace-nowrap tabular">
                {c.startsAt}–{c.endsAt}
              </span>{" "}
              · {c.discipline}
              {showClass && <span className="whitespace-nowrap text-ink-3"> · turma {c.classCode}</span>}
            </p>
            <p className="text-[13px] text-ink-3">
              {c.reason}
              {c.by && ` · cancelada por ${c.byLecturer ? `${c.by} (docente)` : c.by}`}
            </p>
          </div>
          {c.onDate >= today ? (
            <ActionForm
              action={restoreLessonAction.bind(null, c.id, back)}
              submitLabel="Afinal há aula"
              pendingLabel="…"
              variant="quiet"
              confirm={`A aula de ${c.discipline} de ${day(c.onDate).toLowerCase()} volta a realizar-se? Os estudantes são avisados.`}
              className="shrink-0 [&_.btn]:px-2.5 [&_.btn]:py-1 [&_.btn]:text-[12px]"
            />
          ) : (
            <Pill t="neutral">Não houve aula</Pill>
          )}
        </li>
      ))}
    </ul>
  );
}

type BreakItem = {
  id: string;
  startsOn: string;
  endsOn: string;
  label: string;
  kind: BreakKind;
  faculty?: string | null;
};

/** Days without lessons, as a plain list (for docentes and students). */
export function BreakList({ items }: { items: BreakItem[] }) {
  return (
    <ul className="divide-y divide-line border-t border-line">
      {items.map((b) => (
        <li key={b.id} className="px-5 py-3">
          <p className="font-medium">{b.label}</p>
          <p className="text-[13px] text-ink-3">
            {b.startsOn === b.endsOn ? day(b.startsOn) : breakDates(b)} · {BREAK_KIND_LABEL[b.kind]}
          </p>
        </li>
      ))}
    </ul>
  );
}
