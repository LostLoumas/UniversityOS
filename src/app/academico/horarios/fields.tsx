import { FormField } from "@/components/form-field";
import { EPOCH_LABEL, WEEKDAYS } from "@/lib/locale";
import { EXAM_KIND_LABEL, LESSON_KIND_LABEL, TEACHING_DAYS } from "@/lib/timetable";

export const SLOT_LABELS = { offeringId: "Disciplina", weekday: "Dia", startsAt: "Início", endsAt: "Fim", room: "Sala", kind: "Tipo" };
export const EXAM_LABELS = { offeringId: "Disciplina", kind: "Prova", epoch: "Época", date: "Data", time: "Hora", duration: "Duração", room: "Sala" };

type Offering = { id: string; discipline: string; code: string };

export function OfferingSelect({ offerings, value }: { offerings: Offering[]; value?: string }) {
  return (
    <FormField label="Disciplina" className="col-span-2">
      <select name="offeringId" required defaultValue={value ?? ""} className="field">
        <option value="" disabled>
          Escolha…
        </option>
        {offerings.map((o) => (
          <option key={o.id} value={o.id}>
            {o.discipline} ({o.code})
          </option>
        ))}
      </select>
    </FormField>
  );
}

/** Day, times, room and kind of a weekly lesson. */
export function SlotFields({ value }: { value?: { weekday: number; startsAt: string; endsAt: string; room: string | null; kind: string } }) {
  return (
    <>
      <FormField label="Dia">
        <select name="weekday" required defaultValue={value?.weekday ?? 1} className="field">
          {TEACHING_DAYS.map((d) => (
            <option key={d} value={d}>
              {WEEKDAYS[d]}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Tipo">
        <select name="kind" defaultValue={value?.kind ?? "teorica"} className="field">
          {Object.entries(LESSON_KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Início">
        <input name="startsAt" type="time" required defaultValue={value?.startsAt ?? "08:00"} className="field" />
      </FormField>
      <FormField label="Fim">
        <input name="endsAt" type="time" required defaultValue={value?.endsAt ?? "09:30"} className="field" />
      </FormField>
      <FormField label="Sala" required={false} className="col-span-2">
        <input name="room" maxLength={60} defaultValue={value?.room ?? ""} placeholder="Ex.: Sala B-12" className="field" />
      </FormField>
    </>
  );
}

/** Kind, epoch, date, time, duration and room of a test or exam. */
export function ExamFields({
  value,
}: {
  value?: { kind: string; epoch: string; date: string; time: string; durationMinutes: number; room: string | null };
}) {
  return (
    <>
      <FormField label="Prova">
        <select name="kind" defaultValue={value?.kind ?? "frequencia"} className="field">
          {Object.entries(EXAM_KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Época">
        <select name="epoch" defaultValue={value?.epoch ?? "normal"} className="field">
          {Object.entries(EPOCH_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Data">
        <input name="date" type="date" required defaultValue={value?.date} className="field" />
      </FormField>
      <FormField label="Hora">
        <input name="time" type="time" required defaultValue={value?.time ?? "09:00"} className="field" />
      </FormField>
      <FormField label="Duração (minutos)">
        <input name="duration" type="number" min={30} max={300} step={15} required defaultValue={value?.durationMinutes ?? 120} className="field" />
      </FormField>
      <FormField label="Sala" required={false}>
        <input name="room" maxLength={60} defaultValue={value?.room ?? ""} placeholder="Ex.: Anfiteatro A" className="field" />
      </FormField>
    </>
  );
}
