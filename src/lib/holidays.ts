import { addDays, isoWeekday } from "./attendance";

/**
 * Angola's national public holidays (Lei n.º 10/11, as changed by the Lei
 * n.º 11/18), worked out for any year: the fixed dates, the two that move with
 * Easter (Carnaval, the Tuesday 47 days before; Sexta-feira Santa, the Friday
 * before), and the pontes the law adds since 10/09/2018: when a holiday falls
 * on a Tuesday the Monday before is off too, and when on a Thursday the
 * Friday after. Sexta-feira Santa is always a Friday, so it has none; Carnaval
 * is always a Tuesday, so it always has one.
 *
 * Holidays decreed for one year only (an election day, national mourning)
 * and local holidays aren't here: the Secretaria adds them by hand.
 * Dates are calendar dates, "YYYY-MM-DD".
 */

export type Holiday = {
  date: string;
  label: string;
  /** The Monday or Friday the law adds next to a holiday on a Tuesday or Thursday. */
  bridge: boolean;
};

/** The fixed-date national holidays: month, day, name. */
const FIXED: readonly [number, number, string][] = [
  [1, 1, "Dia do Ano Novo"],
  [2, 4, "Dia do Início da Luta Armada de Libertação Nacional"],
  [3, 8, "Dia Internacional da Mulher"],
  [3, 23, "Dia da Libertação da África Austral"],
  [4, 4, "Dia da Paz e da Reconciliação Nacional"],
  [5, 1, "Dia Internacional do Trabalhador"],
  [9, 17, "Dia do Fundador da Nação e do Herói Nacional"],
  [11, 2, "Dia dos Finados"],
  [11, 11, "Dia da Independência Nacional"],
  [12, 25, "Dia de Natal e da Família"],
];

const pad = (n: number) => String(n).padStart(2, "0");

/** Easter Sunday of a year in the Gregorian calendar (the anonymous Gregorian algorithm). */
export function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** "Carnaval (ponte)": at most 80 characters, like any day without lessons. */
const bridgeLabel = (label: string) => `${label} (ponte)`;

/** A year's national holidays and pontes, in date order. */
export function nationalHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const days: Holiday[] = [
    ...FIXED.map(([m, d, label]) => ({
      date: `${year}-${pad(m)}-${pad(d)}`,
      label,
      bridge: false,
    })),
    { date: addDays(easter, -47), label: "Carnaval", bridge: false },
    { date: addDays(easter, -2), label: "Sexta-feira Santa", bridge: false },
  ];
  const bridges: Holiday[] = [];
  for (const h of days) {
    const weekday = isoWeekday(h.date);
    const next = weekday === 2 ? addDays(h.date, -1) : weekday === 4 ? addDays(h.date, 1) : null;
    // A ponte that is itself a holiday is just that holiday.
    if (next && !days.some((x) => x.date === next)) bridges.push({ date: next, label: bridgeLabel(h.label), bridge: true });
  }
  return [...days, ...bridges].sort((a, b) => a.date.localeCompare(b.date) || Number(a.bridge) - Number(b.bridge));
}

/** The national holidays and pontes between two dates, both included (an academic year spans two calendar years). */
export function nationalHolidaysBetween(from: string, until: string): Holiday[] {
  const first = Number(from.slice(0, 4));
  const last = Number(until.slice(0, 4));
  const all: Holiday[] = [];
  // The next year too: a 1 January on a Tuesday makes 31 December a ponte.
  for (let y = first; y <= last + 1; y++) all.push(...nationalHolidays(y));
  return all.filter((h) => from <= h.date && h.date <= until);
}
