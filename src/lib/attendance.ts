import type { InstitutionSettings } from "@/db/schema";

/**
 * Attendance rules: the institution's policy and the calculations every screen
 * shares, so the student, the docente and the Secretaria always see the same
 * percentage. Pure functions, no database.
 */

export type AttendanceMark = "presente" | "falta" | "atraso" | "justificada";

export const ATTENDANCE_MARKS: readonly AttendanceMark[] = ["presente", "atraso", "falta", "justificada"];

export const ATTENDANCE_LABEL: Record<AttendanceMark, string> = {
  presente: "Presente",
  atraso: "Atraso",
  falta: "Falta",
  justificada: "Falta justificada",
};

/** One letter per mark, for dense tables and the roll call buttons. */
export const ATTENDANCE_SHORT: Record<AttendanceMark, string> = {
  presente: "P",
  atraso: "A",
  falta: "F",
  justificada: "J",
};

export const JUSTIFICATION_LABEL = {
  pendente: "Em análise",
  aceite: "Aceite",
  recusada: "Recusada",
} as const;

export type AttendancePolicy = {
  /** Minimum attendance, in percent, to keep the right to sit the exam. */
  minPercent: number;
  /** Below this, the student is warned. */
  warningPercent: number;
  /** This many late arrivals count as one absence; 0 = never. */
  latesPerAbsence: number;
  /** Days after submission during which the docente may still correct a lesson. */
  editDays: number;
};

export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicy = {
  minPercent: 75,
  warningPercent: 85,
  latesPerAbsence: 3,
  editDays: 7,
};

/** No warnings before this many submitted lessons: one absence in the first lesson is not a trend. */
export const LESSONS_BEFORE_ALERTS = 4;

export function attendancePolicy(settings: InstitutionSettings | null | undefined): AttendancePolicy {
  return {
    minPercent: settings?.attendanceMinPercent ?? DEFAULT_ATTENDANCE_POLICY.minPercent,
    warningPercent: settings?.attendanceWarningPercent ?? DEFAULT_ATTENDANCE_POLICY.warningPercent,
    latesPerAbsence: settings?.attendanceLatesPerAbsence ?? DEFAULT_ATTENDANCE_POLICY.latesPerAbsence,
    editDays: settings?.attendanceEditDays ?? DEFAULT_ATTENDANCE_POLICY.editDays,
  };
}

/** Field errors for a policy typed in Definições; empty when it is valid. */
export function validateAttendancePolicy(p: AttendancePolicy): Record<string, string> {
  const errors: Record<string, string> = {};
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (!whole(p.minPercent, 1, 100)) errors.attendanceMinPercent = "Entre 1 e 100%.";
  if (!whole(p.warningPercent, 1, 100)) errors.attendanceWarningPercent = "Entre 1 e 100%.";
  else if (!errors.attendanceMinPercent && p.warningPercent < p.minPercent) {
    errors.attendanceWarningPercent = "O aviso tem de chegar antes do mínimo: use um valor igual ou acima dele.";
  }
  if (!whole(p.latesPerAbsence, 0, 10)) errors.attendanceLatesPerAbsence = "Entre 0 e 10.";
  if (!whole(p.editDays, 0, 60)) errors.attendanceEditDays = "Entre 0 e 60 dias.";
  return errors;
}

export type AttendanceCounts = Record<AttendanceMark, number>;

export const NO_ATTENDANCE: AttendanceCounts = { presente: 0, falta: 0, atraso: 0, justificada: 0 };

export type AttendanceStanding = "regular" | "aviso" | "limite";

export type AttendanceSummary = AttendanceCounts & {
  /** Submitted lessons the student was marked in. */
  total: number;
  /** Faltas plus the late arrivals that add up to absences. Justified absences never count. */
  effectiveAbsences: number;
  /** 0..1, or null before the first lesson. */
  rate: number | null;
  standing: AttendanceStanding;
  /** Whether there are enough lessons for warnings to be sent. */
  alertsDue: boolean;
};

export function countMarks(marks: Iterable<AttendanceMark>): AttendanceCounts {
  const c = { ...NO_ATTENDANCE };
  for (const m of marks) c[m]++;
  return c;
}

export function summarise(counts: AttendanceCounts, policy: AttendancePolicy): AttendanceSummary {
  const total = counts.presente + counts.falta + counts.atraso + counts.justificada;
  const fromLates = policy.latesPerAbsence > 0 ? Math.floor(counts.atraso / policy.latesPerAbsence) : 0;
  const effectiveAbsences = counts.falta + fromLates;
  const rate = total === 0 ? null : (total - effectiveAbsences) / total;
  const percent = rate === null ? 100 : rate * 100;
  // Compare in whole hundredths of a percent, so 75 % exactly is not "below 75".
  const below = (limit: number) => Math.round(percent * 100) < limit * 100;
  const standing: AttendanceStanding = below(policy.minPercent) ? "limite" : below(policy.warningPercent) ? "aviso" : "regular";
  return { ...counts, total, effectiveAbsences, rate, standing, alertsDue: total >= LESSONS_BEFORE_ALERTS };
}

/** "87%" (whole percent, rounded down so nobody is told they are at 75% when they are at 74.6%). */
export function formatRate(rate: number | null) {
  if (rate === null) return "—";
  return `${Math.floor(rate * 100 + 1e-9)}%`;
}

export const STANDING_LABEL: Record<AttendanceStanding, string> = {
  regular: "Regular",
  aviso: "Perto do limite",
  limite: "Abaixo do mínimo",
};

/**
 * Whether the docente may still correct a submitted lesson: within `editDays`
 * of submitting it. Drafts are always editable. The Secretaria is not bound by
 * this window (it needs `presencas.gerir` instead).
 */
export function lecturerMayEdit(
  session: { status: "rascunho" | "submetida"; submittedAt: Date | null },
  policy: AttendancePolicy,
  now = new Date(),
) {
  if (session.status === "rascunho") return true;
  if (!session.submittedAt || policy.editDays === 0) return false;
  return now.getTime() < session.submittedAt.getTime() + policy.editDays * 86_400_000;
}

/** "HH:MM" from a Postgres time ("08:00:00"). */
export function hhmm(time: string | null | undefined) {
  return time ? time.slice(0, 5) : "";
}

/** A valid 24-hour "HH:MM", or null. */
export function parseTime(input: string): string | null {
  const m = /^([01]?\d|2[0-3])[:hH.]([0-5]\d)$/.exec(input.trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/** Totals across disciplines. Late arrivals convert to absences per discipline, as each discipline is judged on its own. */
export function summariseOverall(rows: readonly AttendanceSummary[]) {
  const sum = (k: keyof AttendanceCounts | "total" | "effectiveAbsences") => rows.reduce((n, r) => n + r[k], 0);
  const total = sum("total");
  const effectiveAbsences = sum("effectiveAbsences");
  return {
    presente: sum("presente"),
    falta: sum("falta"),
    atraso: sum("atraso"),
    justificada: sum("justificada"),
    total,
    effectiveAbsences,
    rate: total === 0 ? null : (total - effectiveAbsences) / total,
  };
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a "YYYY-MM-DD" date. */
export function isoWeekday(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
}

/** "YYYY-MM-DD" `days` before or after `date`. */
export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/* ───────────── Looking ahead ───────────── */

/**
 * Timetable lessons still to come: each weekly slot (weekday 1 = Monday … 6 =
 * Saturday) on every date from `from` to `until`, both included, except those
 * already given or cancelled (`taken`, as "YYYY-MM-DD HH:MM") and days
 * without lessons (`closed`, "YYYY-MM-DD").
 */
export function lessonsAhead(
  slots: readonly { weekday: number; startsAt: string }[],
  from: string,
  until: string,
  taken: ReadonlySet<string> = new Set(),
  closed: ReadonlySet<string> = new Set(),
) {
  if (!slots.length || from > until) return 0;
  let n = 0;
  for (let d = from; d <= until; d = addDays(d, 1)) {
    if (closed.has(d)) continue;
    const day = isoWeekday(d);
    for (const slot of slots) if (slot.weekday === day && !taken.has(`${d} ${hhmm(slot.startsAt)}`)) n++;
  }
  return n;
}

export type AbsenceAllowance = {
  /** Lessons the student has been marked in so far. */
  held: number;
  /** Timetable lessons still to come. */
  ahead: number;
  /** held + ahead: what the rate will be counted over at the end. */
  planned: number;
  /** Absences (that count) the minimum allows over the planned lessons. */
  maxAbsences: number;
  /** How many more the student may miss and still reach the minimum; negative when it can no longer be reached. */
  left: number;
};

/**
 * How many more lessons a student may miss and still end the semester at the
 * minimum, if every lesson ahead takes place. Counted in absences that count:
 * a falta is one, and every `latesPerAbsence` late arrivals make one.
 */
export function absenceAllowance(summary: AttendanceSummary, ahead: number, policy: AttendancePolicy): AbsenceAllowance {
  const planned = summary.total + ahead;
  // At the minimum exactly is fine: (planned − absences) / planned ≥ min %.
  const maxAbsences = Math.floor((planned * (100 - policy.minPercent)) / 100);
  return { held: summary.total, ahead, planned, maxAbsences, left: maxAbsences - summary.effectiveAbsences };
}

/**
 * The allowance in words, for the student: "Pode faltar a mais 3 aulas." Below
 * the minimum now, it is said as what it takes to get back to it. Null
 * without a timetable to count by.
 */
export function allowanceText(a: AbsenceAllowance | null, standing: AttendanceStanding = "regular") {
  if (!a) return null;
  if (a.left < 0) return "Mesmo sem faltar mais, já não chega ao mínimo: só faltas justificadas o trazem de volta.";
  const lessons = (n: number) => (n === 1 ? "1 aula" : `${n} aulas`);
  if (standing === "limite") {
    return a.left === 0 ? "Recupera o mínimo se não faltar a mais nenhuma aula." : `Recupera o mínimo se não faltar a mais de ${lessons(a.left)}.`;
  }
  if (a.left === 0) return "Não pode faltar a mais nenhuma aula.";
  return `Pode faltar a mais ${lessons(a.left)}.`;
}
