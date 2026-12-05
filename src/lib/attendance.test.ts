import { describe, expect, it } from "vitest";
import {
  absenceAllowance,
  allowanceText,
  attendancePolicy,
  countMarks,
  DEFAULT_ATTENDANCE_POLICY,
  formatRate,
  isoWeekday,
  lecturerMayEdit,
  lessonsAhead,
  parseTime,
  summarise,
  summariseOverall,
  validateAttendancePolicy,
} from "./attendance";

const policy = DEFAULT_ATTENDANCE_POLICY; // 75 % minimum, warning below 85 %, 3 lates = 1 absence, 7 days to correct

describe("attendance calculations", () => {
  it("counts presences, and never counts justified absences against the student", () => {
    const s = summarise({ presente: 7, falta: 1, atraso: 0, justificada: 2 }, policy);
    expect(s.total).toBe(10);
    expect(s.effectiveAbsences).toBe(1);
    expect(s.rate).toBeCloseTo(0.9);
    expect(s.standing).toBe("regular");
  });

  it("turns every full set of late arrivals into one absence", () => {
    expect(summarise({ presente: 5, falta: 0, atraso: 2, justificada: 0 }, policy).effectiveAbsences).toBe(0);
    expect(summarise({ presente: 3, falta: 0, atraso: 3, justificada: 0 }, policy).effectiveAbsences).toBe(1);
    expect(summarise({ presente: 0, falta: 1, atraso: 7, justificada: 0 }, policy).effectiveAbsences).toBe(3);
    // 0 = late arrivals never count.
    expect(summarise({ presente: 0, falta: 0, atraso: 9, justificada: 0 }, { ...policy, latesPerAbsence: 0 }).rate).toBe(1);
  });

  it("warns below the warning level and flags below the minimum, with exactly the minimum still fine", () => {
    expect(summarise({ presente: 3, falta: 1, atraso: 0, justificada: 0 }, policy).standing).toBe("aviso"); // 75 %: at the minimum
    expect(summarise({ presente: 17, falta: 3, atraso: 0, justificada: 0 }, policy).standing).toBe("regular"); // 85 %
    expect(summarise({ presente: 8, falta: 2, atraso: 0, justificada: 0 }, policy).standing).toBe("aviso"); // 80 %
    expect(summarise({ presente: 7, falta: 3, atraso: 0, justificada: 0 }, policy).standing).toBe("limite"); // 70 %
  });

  it("has no rate and no warnings before the first lesson, and sends warnings only from the 4th lesson", () => {
    const none = summarise(countMarks([]), policy);
    expect(none.rate).toBeNull();
    expect(none.standing).toBe("regular");
    expect(summarise(countMarks(["falta", "falta", "falta"]), policy).alertsDue).toBe(false);
    expect(summarise(countMarks(["falta", "falta", "falta", "presente"]), policy).alertsDue).toBe(true);
  });

  it("totals across disciplines, converting late arrivals per discipline", () => {
    const a = summarise({ presente: 8, falta: 0, atraso: 2, justificada: 0 }, policy); // 2 lates: no absence
    const b = summarise({ presente: 8, falta: 0, atraso: 2, justificada: 0 }, policy);
    const overall = summariseOverall([a, b]);
    expect(overall.total).toBe(20);
    expect(overall.atraso).toBe(4);
    expect(overall.effectiveAbsences).toBe(0);
    expect(overall.rate).toBe(1);
  });

  it("rounds the percentage down, so nobody reads 75% at 74.6%", () => {
    expect(formatRate(0.746)).toBe("74%");
    expect(formatRate(0.75)).toBe("75%");
    expect(formatRate(1)).toBe("100%");
    expect(formatRate(null)).toBe("—");
  });
});

describe("attendance policy", () => {
  it("falls back to the defaults for institutions set up before the policy existed", () => {
    expect(attendancePolicy({ pautaVisibility: "numero", paymentReminderDays: 10, lateFeePercent: 0 })).toEqual(DEFAULT_ATTENDANCE_POLICY);
    expect(attendancePolicy({ pautaVisibility: "numero", paymentReminderDays: 10, lateFeePercent: 0, attendanceMinPercent: 66 }).minPercent).toBe(66);
  });

  it("refuses values that make no sense", () => {
    expect(validateAttendancePolicy(policy)).toEqual({});
    expect(validateAttendancePolicy({ ...policy, minPercent: 0 })).toHaveProperty("attendanceMinPercent");
    expect(validateAttendancePolicy({ ...policy, minPercent: 80, warningPercent: 70 })).toHaveProperty("attendanceWarningPercent");
    expect(validateAttendancePolicy({ ...policy, latesPerAbsence: 2.5 })).toHaveProperty("attendanceLatesPerAbsence");
    expect(validateAttendancePolicy({ ...policy, editDays: Number.NaN })).toHaveProperty("attendanceEditDays");
  });

  it("lets the docente correct a submitted lesson only within the edit window", () => {
    const submittedAt = new Date("2026-11-02T10:00:00Z");
    const lesson = { status: "submetida" as const, submittedAt };
    expect(lecturerMayEdit({ status: "rascunho", submittedAt: null }, policy)).toBe(true);
    expect(lecturerMayEdit(lesson, policy, new Date("2026-11-09T09:59:00Z"))).toBe(true);
    expect(lecturerMayEdit(lesson, policy, new Date("2026-11-09T10:00:00Z"))).toBe(false);
    expect(lecturerMayEdit(lesson, { ...policy, editDays: 0 }, new Date("2026-11-02T10:01:00Z"))).toBe(false);
  });
});

describe("lesson times and dates", () => {
  it("reads times as typed in Angola", () => {
    expect(parseTime("8:00")).toBe("08:00");
    expect(parseTime("09h45")).toBe("09:45");
    expect(parseTime("13.30")).toBe("13:30");
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("manhã")).toBeNull();
  });

  it("knows the weekday of a date", () => {
    expect(isoWeekday("2026-12-01")).toBe(2); // terça-feira
    expect(isoWeekday("2026-12-06")).toBe(7); // domingo
  });
});

describe("lessons left before exclusion", () => {
  const policy = { minPercent: 75, warningPercent: 85, latesPerAbsence: 3, editDays: 7 };
  const counts = (presente: number, falta: number, atraso = 0, justificada = 0) => ({ presente, falta, atraso, justificada });

  it("counts every weekly slot from today to the last day, except lessons already given", () => {
    const slots = [
      { weekday: 1, startsAt: "08:00:00" },
      { weekday: 3, startsAt: "10:00" },
    ];
    // Monday 02/11/2026 to Tuesday 17/11/2026: three Mondays, two Wednesdays.
    expect(lessonsAhead(slots, "2026-11-02", "2026-11-17")).toBe(5);
    expect(lessonsAhead(slots, "2026-11-02", "2026-11-17", new Set(["2026-11-04 10:00"]))).toBe(4);
    // Days without lessons drop every lesson on them: Monday 02/11 and Wednesday 11/11.
    expect(lessonsAhead(slots, "2026-11-02", "2026-11-17", new Set(), new Set(["2026-11-02", "2026-11-11"]))).toBe(3);
    expect(lessonsAhead(slots, "2026-11-18", "2026-11-17")).toBe(0);
    expect(lessonsAhead([], "2026-11-02", "2026-12-31")).toBe(0);
  });

  it("allows the absences that keep the student at the minimum over the planned lessons", () => {
    const a = absenceAllowance(summarise(counts(7, 1), policy), 12, policy);
    expect(a).toEqual({ held: 8, ahead: 12, planned: 20, maxAbsences: 5, left: 4 });
    // At the edge: 5 absences in 20 lessons is 75 %, still fine; a 6th is below.
    expect(summarise(counts(15, 5), policy).standing).not.toBe("limite");
    expect(summarise(counts(14, 6), policy).standing).toBe("limite");
    // Late arrivals add up; justified absences never count.
    expect(absenceAllowance(summarise(counts(5, 1, 3, 2), policy), 9, policy).left).toBe(5 - 2);
    // Too many already: out of reach, whatever happens next.
    expect(absenceAllowance(summarise(counts(2, 6), policy), 10, policy).left).toBe(4 - 6);
  });

  it("says it to the student in words", () => {
    const of = (left: number) => ({ held: 0, ahead: 0, planned: 0, maxAbsences: 0, left });
    expect(allowanceText(of(3))).toBe("Pode faltar a mais 3 aulas.");
    expect(allowanceText(of(1))).toBe("Pode faltar a mais 1 aula.");
    expect(allowanceText(of(0))).toBe("Não pode faltar a mais nenhuma aula.");
    expect(allowanceText(of(-2))).toMatch(/já não chega ao mínimo/);
    expect(allowanceText(null)).toBeNull();
    // Below the minimum now: said as what it takes to get back.
    expect(allowanceText(of(2), "limite")).toBe("Recupera o mínimo se não faltar a mais de 2 aulas.");
    expect(allowanceText(of(0), "limite")).toBe("Recupera o mínimo se não faltar a mais nenhuma aula.");
  });
});
