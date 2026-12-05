/**
 * Angolan localisation: pt-AO, Kwanza, DD/MM/YYYY, Africa/Luanda, +244.
 * Safe to import from client and server components.
 */

export const LOCALE = "pt-AO";
export const TIME_ZONE = "Africa/Luanda";
export const CURRENCY = "AOA";

const kz = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 4500000 cêntimos → "45 000,00 Kz" */
export function formatKz(cents: number) {
  // Intl pt-AO uses a narrow no-break space as group separator; normalise to a
  // regular no-break space so fonts without U+202F render it correctly.
  return `${kz.format(cents / 100).replace(/ /g, " ")} Kz`;
}

const dateFmt = new Intl.DateTimeFormat(LOCALE, {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: TIME_ZONE,
});
const timeFmt = new Intl.DateTimeFormat(LOCALE, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TIME_ZONE,
});
const longDateFmt = new Intl.DateTimeFormat(LOCALE, {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: TIME_ZONE,
});
const monthFmt = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  timeZone: TIME_ZONE,
});

function toDate(value: Date | string) {
  // Plain dates ("2026-10-15") are calendar days in Luanda, not UTC instants.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00+01:00`);
  }
  return typeof value === "string" ? new Date(value) : value;
}

/** → "15/10/2026" */
export function formatDate(value: Date | string) {
  return dateFmt.format(toDate(value));
}

/** → "15/10/2026, 09:30" */
export function formatDateTime(value: Date | string) {
  const d = toDate(value);
  return `${dateFmt.format(d)}, ${timeFmt.format(d)}`;
}

export function formatTime(value: Date | string) {
  return timeFmt.format(toDate(value));
}

/** → "quinta-feira, 15 de outubro" */
export function formatLongDate(value: Date | string) {
  return longDateFmt.format(toDate(value));
}

const MONTH_NAMES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** "2026-10" → "Outubro 2026" */
export function formatMonth(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

/** → { day: "15", month: "out" } for calendar chips */
export function dateParts(value: Date | string) {
  const d = toDate(value);
  return {
    day: dateFmt.format(d).slice(0, 2),
    month: monthFmt.format(d).replace(".", ""),
  };
}

/** Whole days from today (Luanda) until a calendar date; negative if past. */
export function daysUntil(value: Date | string, now = new Date()) {
  const today = new Date(`${todayInLuanda(now)}T12:00:00+01:00`);
  return Math.round((toDate(value).getTime() - today.getTime()) / 86_400_000);
}

/** ISO calendar date (YYYY-MM-DD) in Luanda. */
export function todayInLuanda(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(now);
}

/** "15/03/2005" → "2005-03-15", or null when it isn't a real calendar date. */
export function parseDateDMY(input: string): string | null {
  const m = input.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Lower-case, accent-free form for tolerant comparisons ("Huíla" = "huila"). */
export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
}

/** ISO weekday in Luanda: 1 = segunda … 7 = domingo. */
export function weekdayInLuanda(now = new Date()) {
  const short = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TIME_ZONE }).format(now);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(short) + 1;
}

export const WEEKDAYS = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;

/* ───────────── Phone numbers ───────────── */

/** Normalise an Angolan mobile number to E.164 (+2449XXXXXXXX) or null. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "").replace(/^00/, "");
  const national = digits.startsWith("244") ? digits.slice(3) : digits;
  return /^9\d{8}$/.test(national) ? `+244${national}` : null;
}

/** +244923456789 → "+244 923 456 789" */
export function formatPhone(e164: string | null | undefined) {
  if (!e164) return "—";
  const m = e164.match(/^\+244(\d{3})(\d{3})(\d{3})$/);
  return m ? `+244 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

/* ───────────── Identification ───────────── */

/** Bilhete de Identidade: 9 digits, 2 letters (province code), 3 digits. */
export function isValidBI(value: string) {
  return /^\d{9}[A-Z]{2}\d{3}$/.test(value.trim().toUpperCase());
}

/** NIF of a person equals the BI number; companies use 10 digits. */
export function isValidNIF(value: string) {
  const v = value.trim().toUpperCase();
  return isValidBI(v) || /^\d{10}$/.test(v);
}

/** The 21 provinces under the 2024 political-administrative division. */
export const PROVINCES = [
  "Bengo",
  "Benguela",
  "Bié",
  "Cabinda",
  "Cuando",
  "Cubango",
  "Cuanza Norte",
  "Cuanza Sul",
  "Cunene",
  "Huambo",
  "Huíla",
  "Icolo e Bengo",
  "Luanda",
  "Lunda Norte",
  "Lunda Sul",
  "Malanje",
  "Moxico",
  "Moxico Leste",
  "Namibe",
  "Uíge",
  "Zaire",
] as const;

export function formatAddress(a: {
  street?: string | null;
  neighbourhood?: string | null;
  municipality?: string | null;
  province?: string | null;
}) {
  return [a.street, a.neighbourhood, a.municipality, a.province].filter(Boolean).join(", ");
}

/* ───────────── Academic vocabulary ───────────── */

export const REGIME_LABEL = {
  regular: "Regular (diurno)",
  pos_laboral: "Pós-laboral",
  fim_de_semana: "Fim de semana",
} as const;

export const ENROLLMENT_LABEL = {
  matriculado: "Matriculado",
  inscrito: "Inscrito",
  suspenso: "Matrícula suspensa",
  anulado: "Matrícula anulada",
  concluido: "Curso concluído",
} as const;

export const EPOCH_LABEL = {
  normal: "Época normal",
  recurso: "Época de recurso",
  especial: "Época especial",
} as const;

export const SHEET_STATUS_LABEL = {
  rascunho: "Em lançamento",
  submetida: "Aguarda validação",
  validada: "Validada",
  publicada: "Publicada",
  devolvida: "Devolvida",
} as const;

/** Kinds of charge, in the plural, as report rows. */
export const INVOICE_KIND_LABEL = {
  propina: "Propinas",
  matricula: "Matrículas",
  inscricao: "Confirmações de matrícula",
  emolumento: "Emolumentos",
  multa: "Multas por atraso",
} as const;

export const PAYMENT_METHOD_LABEL = {
  multicaixa_express: "Multicaixa Express",
  referencia_multicaixa: "Pagamento por referência",
  transferencia: "Transferência bancária",
  tpa: "TPA",
  numerario: "Numerário",
  deposito: "Depósito bancário",
} as const;

export function ordinalYear(n: number) {
  return `${n}.º ano`;
}
