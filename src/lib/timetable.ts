import { parseTime } from "./attendance";
import { parseDateDMY } from "./locale";

/**
 * Timetable and exam calendar rules shared by the Secretaria's screens and
 * the data layer. Pure, no database. Times are Luanda wall-clock times
 * (Africa/Luanda, UTC+1, no daylight saving).
 */

export const LESSON_KIND_LABEL = { teorica: "Teórica", pratica: "Prática" } as const;
export type LessonKind = keyof typeof LESSON_KIND_LABEL;

export const EXAM_KIND_LABEL = { frequencia: "Prova de frequência", exame: "Exame" } as const;
export type ExamKind = keyof typeof EXAM_KIND_LABEL;

/** Lessons run Monday (1) to Saturday (6). */
export const TEACHING_DAYS = [1, 2, 3, 4, 5, 6] as const;

/** Earliest start and latest end of a lesson or exam. */
export const DAY_OPENS = "06:00";
export const DAY_CLOSES = "23:00";

/** Whether two [start, end) intervals of "HH:MM" overlap. Touching ends ("08:00–09:30" and "09:30–11:00") don't. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart < bEnd && bStart < aEnd;
}

/** For each item, the others it clashes with (`clash` is symmetric). */
export function clashesAmong<T extends { id: string }>(items: T[], clash: (a: T, b: T) => boolean) {
  const found = new Map<string, T[]>();
  items.forEach((a, i) => {
    for (const b of items.slice(i + 1)) {
      if (!clash(a, b)) continue;
      found.set(a.id, [...(found.get(a.id) ?? []), b]);
      found.set(b.id, [...(found.get(b.id) ?? []), a]);
    }
  });
  return found;
}

/** "HH:MM" plus minutes, or null past midnight. */
export function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  if (total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The room chosen from the list: an id, or null for "no room yet". */
function parseRoomId(input: string, errors: Record<string, string>) {
  const t = input.trim();
  if (!t) return null;
  if (!UUID.test(t)) errors.roomId = "Escolha uma sala da lista.";
  return t;
}

type Times = { weekday: number; startsAt: string; endsAt: string };

/** Day and times of a weekly period (a lesson, or a time the docente can't teach). */
function parseWeekly(input: { weekday: string; startsAt: string; endsAt: string }, errors: Record<string, string>, what: string): Times {
  const weekday = Number(input.weekday);
  if (!TEACHING_DAYS.includes(weekday as (typeof TEACHING_DAYS)[number])) errors.weekday = "Escolha um dia de segunda a sábado.";
  const startsAt = parseTime(input.startsAt);
  const endsAt = parseTime(input.endsAt);
  if (!startsAt) errors.startsAt = "Hora no formato 08:00.";
  if (!endsAt) errors.endsAt = "Hora no formato 09:30.";
  if (startsAt && endsAt) {
    if (endsAt <= startsAt) errors.endsAt = `${what} tem de acabar depois de começar.`;
    else if (startsAt < DAY_OPENS || endsAt > DAY_CLOSES) errors.startsAt = `Entre as ${DAY_OPENS} e as ${DAY_CLOSES}.`;
  }
  return { weekday, startsAt: startsAt ?? "", endsAt: endsAt ?? "" };
}

export type SlotInput = { weekday: string; startsAt: string; endsAt: string; roomId: string; kind: string };
export type Slot = Times & { roomId: string | null; kind: LessonKind };

/** A weekly lesson as typed in the form, checked; field errors keyed by field name. */
export function parseSlot(input: SlotInput): { slot: Slot } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const times = parseWeekly(input, errors, "A aula");
  const kind = input.kind === "pratica" ? "pratica" : input.kind === "teorica" ? "teorica" : null;
  if (!kind) errors.kind = "Escolha teórica ou prática.";
  const roomId = parseRoomId(input.roomId, errors);
  if (Object.keys(errors).length) return { errors };
  return { slot: { ...times, roomId, kind: kind! } };
}

/** Monday 1 … Sunday 7 of a YYYY-MM-DD date. */
export const weekdayOfDate = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;

export type UnavailabilityInput = { weekday: string; startsAt: string; endsAt: string; note: string; semesterId: string; onDate: string };
export type Unavailability = Times & { note: string | null; semesterId: string | null; onDate: string | null };

/**
 * A time a docente can't teach: every week (e.g. Tuesday 08:00–12:00), in every
 * semester or one, or on one date only (`onDate`, YYYY-MM-DD or DD/MM/YYYY;
 * its weekday is then the date's and no semester applies).
 */
export function parseUnavailability(input: UnavailabilityInput): { period: Unavailability } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  let onDate: string | null = null;
  let weekday = input.weekday;
  if (input.onDate.trim()) {
    onDate = parseDate(input.onDate);
    if (!onDate) errors.onDate = "Data no formato DD/MM/AAAA.";
    else if (weekdayOfDate(onDate) === 7) errors.onDate = "É um domingo: escolha um dia de segunda a sábado.";
    else weekday = String(weekdayOfDate(onDate));
  }
  const times = parseWeekly({ ...input, weekday: onDate || errors.onDate ? "1" : weekday }, errors, "O período");
  if (onDate && !errors.onDate) times.weekday = weekdayOfDate(onDate);
  const note = input.note.replace(/\s+/g, " ").trim() || null;
  if (note && note.length > 120) errors.note = "No máximo 120 caracteres.";
  const semesterId = onDate ? null : input.semesterId.trim() || null;
  if (semesterId && !UUID.test(semesterId)) errors.semesterId = "Escolha o semestre da lista.";
  if (Object.keys(errors).length) return { errors };
  return { period: { ...times, note, semesterId, onDate } };
}

/** Room names compare without case or extra spaces: "sala b-12" is "Sala B-12". */
export function cleanRoom(input: string | null | undefined) {
  const t = (input ?? "").replace(/\s+/g, " ").trim();
  return t || null;
}

export const MAX_ROOM_CAPACITY = 2000;

export const ROOM_KIND_LABEL = { sala: "Sala de aula", laboratorio: "Laboratório", anfiteatro: "Anfiteatro", outro: "Outro espaço" } as const;
export type RoomKind = keyof typeof ROOM_KIND_LABEL;

/** What a room may have, in the order shown. */
export const ROOM_EQUIPMENT_LABEL = {
  projector: "Projector",
  computadores: "Computadores",
  quadro_interactivo: "Quadro interactivo",
  som: "Som e microfone",
  ar_condicionado: "Ar condicionado",
  acessivel: "Acesso para cadeira de rodas",
} as const;
export type RoomEquipment = keyof typeof ROOM_EQUIPMENT_LABEL;

export type RoomInput = { name: string; capacity: string; kind: string; building: string; facultyId: string; equipment: string[] };
export type Room = { name: string; capacity: number; kind: RoomKind; building: string | null; facultyId: string | null; equipment: RoomEquipment[] };

/** A room as typed in the form: name, seats, kind, building and the faculty that looks after it (empty: the whole university). */
export function parseRoom(input: RoomInput): { room: Room } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const kind = (Object.keys(ROOM_KIND_LABEL) as RoomKind[]).find((k) => k === input.kind) ?? null;
  if (!kind) errors.kind = "Escolha o tipo de espaço.";
  const building = cleanRoom(input.building);
  if (building && building.length > 60) errors.building = "No máximo 60 caracteres.";
  const facultyId = input.facultyId.trim() || null;
  if (facultyId && !UUID.test(facultyId)) errors.facultyId = "Escolha a faculdade da lista.";
  const known = Object.keys(ROOM_EQUIPMENT_LABEL) as RoomEquipment[];
  if (input.equipment.some((e) => !known.includes(e as RoomEquipment))) errors.equipment = "Escolha o equipamento da lista.";
  const equipment = known.filter((k) => input.equipment.includes(k));
  const name = cleanRoom(input.name);
  if (!name || name.length < 2) errors.name = "Indique o nome da sala, ex.: Sala B-12.";
  else if (name.length > 60) errors.name = "No máximo 60 caracteres.";
  const capacity = Number(input.capacity.trim());
  if (!input.capacity.trim() || !Number.isInteger(capacity) || capacity < 1 || capacity > MAX_ROOM_CAPACITY) {
    errors.capacity = `Um número de lugares entre 1 e ${MAX_ROOM_CAPACITY}.`;
  }
  if (Object.keys(errors).length) return { errors };
  return { room: { name: name!, capacity, kind: kind!, building, facultyId, equipment } };
}

/** "Sala B-12 (Edifício B) · 40 lugares", the way a room is offered in the forms. */
export const roomOption = (r: { name: string; capacity: number | null; building?: string | null }) =>
  `${r.name}${r.building ? ` (${r.building})` : ""} · ${r.capacity === null ? "lugares por indicar" : `${r.capacity} ${r.capacity === 1 ? "lugar" : "lugares"}`}`;

/** Students per invigilator when the university hasn't set it. */
export const DEFAULT_STUDENTS_PER_INVIGILATOR = 40;

/** Students per invigilator under the university's settings; 0 = not checked. */
export const studentsPerInvigilator = (settings: { studentsPerInvigilator?: number } | null | undefined) =>
  settings?.studentsPerInvigilator ?? DEFAULT_STUDENTS_PER_INVIGILATOR;

/** People needed to watch over a test (the discipline's docente counts as one); 0 when not checked. */
export const invigilatorsNeeded = (enrolled: number, perInvigilator: number) => (perInvigilator > 0 && enrolled > 0 ? Math.ceil(enrolled / perInvigilator) : 0);

/** More students enrolled than the room seats (rooms with no seats given are never overfull). */
export const overfull = (capacity: number | null | undefined, enrolled: number) => capacity !== null && capacity !== undefined && enrolled > capacity;

export type ExamInput = { kind: string; epoch: string; date: string; time: string; duration: string; roomId: string };
export type Exam = { kind: ExamKind; epoch: "normal" | "recurso" | "especial"; date: string; time: string; durationMinutes: number; roomId: string | null };

/** An exam as typed in the form, checked. `date` is YYYY-MM-DD (the date input) or DD/MM/YYYY. */
export function parseExam(input: ExamInput): { exam: Exam } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const kind = input.kind === "frequencia" || input.kind === "exame" ? input.kind : null;
  if (!kind) errors.kind = "Escolha frequência ou exame.";
  const epoch = input.epoch === "normal" || input.epoch === "recurso" || input.epoch === "especial" ? input.epoch : null;
  if (!epoch) errors.epoch = "Escolha a época.";
  const date = parseDate(input.date);
  if (!date) errors.date = "Data no formato DD/MM/AAAA.";
  const time = parseTime(input.time);
  if (!time) errors.time = "Hora no formato 09:00.";
  const durationMinutes = Number(input.duration);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 30 || durationMinutes > 300) errors.duration = "Entre 30 e 300 minutos.";
  else if (time) {
    const end = addMinutes(time, durationMinutes);
    if (time < DAY_OPENS || !end || end > DAY_CLOSES) errors.time = `As provas decorrem entre as ${DAY_OPENS} e as ${DAY_CLOSES}.`;
  }
  const roomId = parseRoomId(input.roomId, errors);
  if (Object.keys(errors).length) return { errors };
  return { exam: { kind: kind!, epoch: epoch!, date: date!, time: time!, durationMinutes, roomId } };
}

function parseDate(input: string): string | null {
  const t = input.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return iso ? parseDateDMY(`${iso[3]}/${iso[2]}/${iso[1]}`) : parseDateDMY(t);
}

/** The instant of a Luanda date and time. */
export function luandaInstant(date: string, time: string) {
  return new Date(`${date}T${time}:00+01:00`);
}

/** Luanda date (YYYY-MM-DD) and time (HH:MM) of an instant: what the edit form shows. */
export function luandaParts(at: Date) {
  const shifted = new Date(at.getTime() + 60 * 60 * 1000);
  const iso = shifted.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
