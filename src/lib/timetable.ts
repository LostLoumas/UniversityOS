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

/** "HH:MM" plus minutes, or null past midnight. */
export function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  if (total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export type SlotInput = { weekday: string; startsAt: string; endsAt: string; room: string; kind: string };
export type Slot = { weekday: number; startsAt: string; endsAt: string; room: string | null; kind: LessonKind };

/** A weekly lesson as typed in the form, checked; field errors keyed by field name. */
export function parseSlot(input: SlotInput): { slot: Slot } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const weekday = Number(input.weekday);
  if (!TEACHING_DAYS.includes(weekday as (typeof TEACHING_DAYS)[number])) errors.weekday = "Escolha um dia de segunda a sábado.";
  const startsAt = parseTime(input.startsAt);
  const endsAt = parseTime(input.endsAt);
  if (!startsAt) errors.startsAt = "Hora no formato 08:00.";
  if (!endsAt) errors.endsAt = "Hora no formato 09:30.";
  if (startsAt && endsAt) {
    if (endsAt <= startsAt) errors.endsAt = "A aula tem de acabar depois de começar.";
    else if (startsAt < DAY_OPENS || endsAt > DAY_CLOSES) errors.startsAt = `As aulas decorrem entre as ${DAY_OPENS} e as ${DAY_CLOSES}.`;
  }
  const kind = input.kind === "pratica" ? "pratica" : input.kind === "teorica" ? "teorica" : null;
  if (!kind) errors.kind = "Escolha teórica ou prática.";
  const room = cleanRoom(input.room);
  if (room && room.length > 60) errors.room = "No máximo 60 caracteres.";
  if (Object.keys(errors).length) return { errors };
  return { slot: { weekday, startsAt: startsAt!, endsAt: endsAt!, room, kind: kind! } };
}

/** Room names compare without case or extra spaces: "sala b-12" is "Sala B-12". */
export function cleanRoom(input: string | null | undefined) {
  const t = (input ?? "").replace(/\s+/g, " ").trim();
  return t || null;
}
export const sameRoom = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export type ExamInput = { kind: string; epoch: string; date: string; time: string; duration: string; room: string };
export type Exam = { kind: ExamKind; epoch: "normal" | "recurso" | "especial"; date: string; time: string; durationMinutes: number; room: string | null };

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
  const room = cleanRoom(input.room);
  if (room && room.length > 60) errors.room = "No máximo 60 caracteres.";
  if (Object.keys(errors).length) return { errors };
  return { exam: { kind: kind!, epoch: epoch!, date: date!, time: time!, durationMinutes, room } };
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
