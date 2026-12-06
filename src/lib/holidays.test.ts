import { describe, expect, it } from "vitest";
import { easterSunday, nationalHolidays, nationalHolidaysBetween } from "./holidays";

const on = (year: number) => new Map(nationalHolidays(year).map((h) => [h.date, h]));

describe("national holidays", () => {
  it("works out Easter Sunday", () => {
    expect(easterSunday(2008)).toBe("2008-03-23");
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2038)).toBe("2038-04-25");
    expect(easterSunday(2285)).toBe("2285-03-22");
  });

  it("lists the year's holidays, Carnaval and Sexta-feira Santa from Easter, and the pontes", () => {
    const days = nationalHolidays(2027);
    expect(days.map((h) => h.date)).toEqual([
      "2027-01-01",
      "2027-02-04",
      "2027-02-05",
      "2027-02-08",
      "2027-02-09",
      "2027-03-08",
      "2027-03-22",
      "2027-03-23",
      "2027-03-26",
      "2027-04-04",
      "2027-05-01",
      "2027-09-17",
      "2027-11-01",
      "2027-11-02",
      "2027-11-11",
      "2027-11-12",
      "2027-12-25",
    ]);
    const y = on(2027);
    expect(y.get("2027-02-09")).toEqual({ date: "2027-02-09", label: "Carnaval", bridge: false });
    expect(y.get("2027-02-08")).toEqual({ date: "2027-02-08", label: "Carnaval (ponte)", bridge: true });
    expect(y.get("2027-03-26")?.label).toBe("Sexta-feira Santa");
    // A Thursday holiday: the Friday after is off too.
    expect(y.get("2027-02-05")).toEqual({ date: "2027-02-05", label: "Dia do Início da Luta Armada de Libertação Nacional (ponte)", bridge: true });
    // A Tuesday one: the Monday before.
    expect(y.get("2027-03-22")?.label).toBe("Dia da Libertação da África Austral (ponte)");
    // Weekends and Mondays, Wednesdays and Fridays have none.
    expect(days.filter((h) => h.bridge)).toHaveLength(5);
    expect(days.every((h) => h.label.length <= 80)).toBe(true);
  });

  it("gives no ponte that is already a holiday", () => {
    // 2008: Carnaval on Tuesday 5 February, its Monday the 4th of February holiday.
    const y = nationalHolidays(2008).filter((h) => h.date === "2008-02-04");
    expect(y).toEqual([{ date: "2008-02-04", label: "Dia do Início da Luta Armada de Libertação Nacional", bridge: false }]);
  });

  it("takes an academic year across two calendar years, with a ponte from the next one", () => {
    const year = nationalHolidaysBetween("2026-10-05", "2027-07-30");
    expect(year[0].date).toBe("2026-11-02");
    expect(year.at(-1)?.date).toBe("2027-05-01");
    expect(year.some((h) => h.date === "2027-09-17")).toBe(false);
    // 1 January 2030 is a Tuesday: 31 December 2029 is a ponte, though 2030 starts after the range.
    expect(nationalHolidaysBetween("2029-12-26", "2029-12-31").map((h) => h.label)).toEqual(["Dia do Ano Novo (ponte)"]);
    // 1 January 2026 is a Thursday: 2 January is off too.
    expect(nationalHolidaysBetween("2026-01-01", "2026-01-02").map((h) => h.bridge)).toEqual([false, true]);
  });
});
