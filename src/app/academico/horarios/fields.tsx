import { FormField } from "@/components/form-field";
import { EPOCH_LABEL, WEEKDAYS } from "@/lib/locale";
import { Segmented } from "@/components/ui";
import { EXAM_KIND_LABEL, LESSON_KIND_LABEL, roomOption, TEACHING_DAYS } from "@/lib/timetable";

export const SLOT_LABELS = { offeringId: "Disciplina", weekday: "Dia", startsAt: "Início", endsAt: "Fim", roomId: "Sala", kind: "Tipo" };
export const EXAM_LABELS = {
  offeringId: "Disciplina",
  kind: "Prova",
  epoch: "Época",
  date: "Data",
  time: "Hora",
  duration: "Duração",
  roomId: "Sala",
  invigilators: "Vigilantes",
};
export const ROOM_LABELS = { name: "Nome", capacity: "Lugares", kind: "Tipo", building: "Edifício", facultyId: "Faculdade", equipment: "Equipamento" };
export const PERIOD_LABELS = { lecturerId: "Docente", weekday: "Dia", onDate: "Data", startsAt: "Das", endsAt: "Às", note: "Motivo", semesterId: "Quando", cancelLessons: "Aulas desse dia" };

type Offering = { id: string; discipline: string; code: string; enrolled?: number };
export type RoomChoice = { id: string; name: string; capacity: number | null; active: boolean; building?: string | null };
export type PersonChoice = { id: string; name: string; kind?: string };
export { PeriodFields, type SemesterChoice } from "./period-fields";

const TABS = [
  { key: "turmas", href: "/academico/horarios", label: "Turmas" },
  { key: "salas", href: "/academico/horarios/salas", label: "Salas" },
  { key: "docentes", href: "/academico/horarios/docentes", label: "Docentes" },
  { key: "calendario", href: "/academico/horarios/calendario", label: "Calendário" },
];

/** Turmas, rooms, docentes' availability and the lesson calendar: the parts of the timetable area. */
export function TimetableTabs({ current }: { current: "turmas" | "salas" | "docentes" | "calendario" }) {
  return <Segmented active={current} items={TABS} />;
}

/** The rooms in use, plus the one already chosen even if it has since been retired. */
export function RoomSelect({ rooms, value, className }: { rooms: RoomChoice[]; value?: string | null; className?: string }) {
  const choices = rooms.filter((r) => r.active || r.id === value);
  return (
    <FormField label="Sala" required={false} className={className}>
      <select name="roomId" defaultValue={value ?? ""} className="field">
        <option value="">Sem sala por agora</option>
        {choices.map((r) => (
          <option key={r.id} value={r.id}>
            {roomOption(r)}
            {r.active ? "" : " (retirada)"}
          </option>
        ))}
      </select>
    </FormField>
  );
}

export function OfferingSelect({ offerings, value }: { offerings: Offering[]; value?: string }) {
  return (
    <FormField label="Disciplina" className="col-span-2">
      <select name="offeringId" required defaultValue={value ?? ""} className="field">
        <option value="" disabled>
          Escolha…
        </option>
        {offerings.map((o) => (
          <option key={o.id} value={o.id}>
            {o.discipline} ({o.code}){o.enrolled ? ` · ${o.enrolled} ${o.enrolled === 1 ? "inscrito" : "inscritos"}` : ""}
          </option>
        ))}
      </select>
    </FormField>
  );
}

/** Day, times, room and kind of a weekly lesson. */
export function SlotFields({ rooms, value }: { rooms: RoomChoice[]; value?: { weekday: number; startsAt: string; endsAt: string; roomId: string | null; kind: string } }) {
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
      <RoomSelect rooms={rooms} value={value?.roomId} className="col-span-2" />
    </>
  );
}

/** Kind, epoch, date, time, duration, room and invigilators of a test or exam. */
export function ExamFields({
  rooms,
  invigilators,
  value,
}: {
  rooms: RoomChoice[];
  invigilators: PersonChoice[];
  value?: { kind: string; epoch: string; date: string; time: string; durationMinutes: number; roomId: string | null; invigilators?: PersonChoice[] };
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
      <RoomSelect rooms={rooms} value={value?.roomId} />
      <InvigilatorPicker choices={invigilators} value={value?.invigilators?.map((i) => i.id)} />
    </>
  );
}

/** People who watch over a test or exam besides the discipline's own docente: docentes or Secretaria staff. */
function InvigilatorPicker({ choices, value = [] }: { choices: PersonChoice[]; value?: string[] }) {
  if (choices.length === 0) return null;
  const picked = choices.filter((c) => value.includes(c.id));
  return (
    <fieldset className="col-span-full">
      <details className="rounded-xl border border-line bg-surface open:pb-2">
        <summary className="flex cursor-pointer list-none items-baseline gap-2 px-3 py-2 text-[13px] [&::-webkit-details-marker]:hidden">
          <span className="font-semibold text-ink-2">Vigilantes</span>
          <span className="min-w-0 flex-1 truncate text-ink-3">{picked.length ? picked.map((c) => c.name).join(", ") : "Só o docente da disciplina"}</span>
          <span className="text-[12px] font-semibold text-rio">Escolher</span>
        </summary>
        <div className="grid max-h-48 gap-0.5 overflow-y-auto px-2 sm:grid-cols-2">
          {choices.map((c) => (
            <label key={c.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-canvas">
              <input type="checkbox" name="invigilators" value={c.id} defaultChecked={value.includes(c.id)} className="size-4 accent-rio" />
              <span className="min-w-0">
                {c.name}
                {c.kind && <span className="ml-1 text-[11px] text-ink-3">{c.kind}</span>}
              </span>
            </label>
          ))}
        </div>
        <p className="px-3 pt-1 text-[12px] text-ink-3">
          Docentes ou pessoal da Secretaria. Cada vigilante é avisado e vê a prova no seu horário; não pode estar noutra prova nem indisponível a essa hora.
        </p>
      </details>
    </fieldset>
  );
}
