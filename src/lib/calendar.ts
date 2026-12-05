import { addDays, isoWeekday } from "./attendance";
import { formatDate, parseDateDMY } from "./locale";

/**
 * The lesson calendar: days without lessons (feriados, pausas) and single
 * lessons cancelled. Pure rules shared by the screens and the data layer;
 * dates are Luanda calendar dates, "YYYY-MM-DD".
 */

export const BREAK_KIND_LABEL = {
  feriado: "Feriado",
  pausa: "Pausa lectiva",
  outro: "Sem aulas",
} as const;
export type BreakKind = keyof typeof BREAK_KIND_LABEL;

/** The longest stretch one entry may cover: a pausa lectiva, not a whole semester. */
export const MAX_BREAK_DAYS = 62;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A date from the date input (YYYY-MM-DD) or typed as DD/MM/YYYY. */
export function parseCalendarDate(input: string): string | null {
  const t = input.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return iso ? parseDateDMY(`${iso[3]}/${iso[2]}/${iso[1]}`) : parseDateDMY(t);
}

/** Days from `a` to `b`, both included. */
export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000) + 1;
}

export type BreakInput = {
  startsOn: string;
  endsOn: string;
  label: string;
  kind: string;
  facultyId: string;
};
export type Break = {
  startsOn: string;
  endsOn: string;
  label: string;
  kind: BreakKind;
  facultyId: string | null;
};

/** A day or stretch without lessons as typed in the form. With no end date, it is one day. */
export function parseBreak(input: BreakInput): { value: Break } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const startsOn = parseCalendarDate(input.startsOn);
  if (!startsOn) errors.startsOn = "Data no formato DD/MM/AAAA.";
  const endsOn = input.endsOn.trim() ? parseCalendarDate(input.endsOn) : startsOn;
  if (input.endsOn.trim() && !endsOn) errors.endsOn = "Data no formato DD/MM/AAAA.";
  if (startsOn && endsOn) {
    if (endsOn < startsOn) errors.endsOn = "O último dia não pode ser antes do primeiro.";
    else if (daysBetween(startsOn, endsOn) > MAX_BREAK_DAYS) errors.endsOn = `No máximo ${MAX_BREAK_DAYS} dias seguidos.`;
  }
  const label = input.label.replace(/\s+/g, " ").trim();
  if (label.length < 3) errors.label = "Indique o motivo, ex.: Dia da Independência Nacional.";
  else if (label.length > 80) errors.label = "No máximo 80 caracteres.";
  const kind = (Object.keys(BREAK_KIND_LABEL) as BreakKind[]).find((k) => k === input.kind) ?? null;
  if (!kind) errors.kind = "Escolha o tipo.";
  const facultyId = input.facultyId.trim() || null;
  if (facultyId && !UUID.test(facultyId)) errors.facultyId = "Escolha a faculdade da lista.";
  if (Object.keys(errors).length) return { errors };
  return {
    value: {
      startsOn: startsOn!,
      endsOn: endsOn!,
      label,
      kind: kind!,
      facultyId,
    },
  };
}

export type CancellationInput = {
  slotId: string;
  date: string;
  reason: string;
};

/** A weekly lesson to cancel on one date, as typed in the form. The date's weekday is checked against the lesson's by the caller. */
export function parseCancellation(input: CancellationInput): { value: { slotId: string; date: string; reason: string } } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const slotId = input.slotId.trim();
  if (!UUID.test(slotId)) errors.slotId = "Escolha a aula da lista.";
  const date = parseCalendarDate(input.date);
  if (!date) errors.date = "Data no formato DD/MM/AAAA.";
  const reason = input.reason.replace(/\s+/g, " ").trim();
  if (reason.length < 5) errors.reason = "Diga aos estudantes porquê, em poucas palavras.";
  else if (reason.length > 200) errors.reason = "No máximo 200 caracteres.";
  if (Object.keys(errors).length) return { errors };
  return { value: { slotId, date: date!, reason } };
}

/** Every date a list of breaks covers, between `from` and `until` (both included). */
export function closedDays(breaks: readonly { startsOn: string; endsOn: string }[], from: string, until: string) {
  const days = new Set<string>();
  for (const b of breaks) {
    const start = b.startsOn > from ? b.startsOn : from;
    const end = b.endsOn < until ? b.endsOn : until;
    for (let d = start; d <= end; d = addDays(d, 1)) days.add(d);
  }
  return days;
}

/** "25/12/2026" or "21/12/2026 a 01/01/2027". */
export const breakDates = (b: { startsOn: string; endsOn: string }) =>
  b.startsOn === b.endsOn ? formatDate(b.startsOn) : `${formatDate(b.startsOn)} a ${formatDate(b.endsOn)}`;

/** The next date (from `from`, included) a weekly lesson on `weekday` falls on. */
export function nextOccurrence(weekday: number, from: string) {
  return addDays(from, (weekday - isoWeekday(from) + 7) % 7);
}

/** What the page says after a day off that also cancelled lessons. */
export function cancelledNote(n: number) {
  if (n === 0) return "Não havia aulas por cancelar nesse período.";
  return n === 1 ? "A aula desse período foi cancelada e os estudantes avisados." : `As ${n} aulas desse período foram canceladas e os estudantes avisados.`;
}

/**
 * Whether a weekly lesson's next date (today included) has no lesson: it was
 * cancelled, or the day has none for the lesson's faculty. Null when it happens.
 */
export function nextLessonGap(
  slot: { id: string; weekday: number },
  today: string,
  cancelled: readonly { slotId: string; onDate: string; reason: string }[],
  breaks: readonly {
    startsOn: string;
    endsOn: string;
    label: string;
    facultyId: string | null;
  }[],
  facultyId: string | null | undefined,
) {
  const date = nextOccurrence(slot.weekday, today);
  const c = cancelled.find((x) => x.slotId === slot.id && x.onDate === date);
  if (c) return { date, why: c.reason, cancelled: true };
  const b = breaks.find((x) => (x.facultyId === null || x.facultyId === facultyId) && x.startsOn <= date && date <= x.endsOn);
  if (b) return { date, why: b.label, cancelled: false };
  return null;
}
