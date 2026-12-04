import { describe, expect, it } from "vitest";
import { addMinutes, luandaInstant, luandaParts, overlaps, parseExam, parseSlot, sameRoom } from "./timetable";

describe("timetable rules", () => {
  it("treats touching lessons as not overlapping", () => {
    expect(overlaps("08:00", "09:30", "09:30", "11:00")).toBe(false);
    expect(overlaps("08:00", "09:30", "09:00", "10:00")).toBe(true);
    expect(overlaps("10:00", "11:00", "08:00", "12:00")).toBe(true);
  });

  it("checks a weekly lesson", () => {
    expect(parseSlot({ weekday: "2", startsAt: "8:00", endsAt: "09h30", room: "  Sala   B-12 ", kind: "teorica" })).toEqual({
      slot: { weekday: 2, startsAt: "08:00", endsAt: "09:30", room: "Sala B-12", kind: "teorica" },
    });
    const bad = parseSlot({ weekday: "7", startsAt: "10:00", endsAt: "09:00", room: "", kind: "seminario" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["endsAt", "kind", "weekday"]);
    const late = parseSlot({ weekday: "1", startsAt: "22:30", endsAt: "23:30", room: "", kind: "pratica" });
    expect("errors" in late && late.errors.startsAt).toMatch(/entre as 06:00 e as 23:00/);
  });

  it("checks a test or exam, in DD/MM/AAAA or ISO", () => {
    const ok = parseExam({ kind: "frequencia", epoch: "normal", date: "11/12/2026", time: "09:00", duration: "120", room: "Anfiteatro A" });
    expect(ok).toEqual({ exam: { kind: "frequencia", epoch: "normal", date: "2026-12-11", time: "09:00", durationMinutes: 120, room: "Anfiteatro A" } });
    expect(parseExam({ kind: "exame", epoch: "recurso", date: "2027-02-10", time: "14:00", duration: "90", room: "" })).toMatchObject({
      exam: { date: "2027-02-10", room: null },
    });
    const bad = parseExam({ kind: "oral", epoch: "x", date: "31/02/2027", time: "25:00", duration: "10", room: "" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["date", "duration", "epoch", "kind", "time"]);
    const tooLate = parseExam({ kind: "exame", epoch: "normal", date: "2027-02-10", time: "21:30", duration: "120", room: "" });
    expect("errors" in tooLate && tooLate.errors.time).toBeTruthy();
  });

  it("works in Luanda time", () => {
    const at = luandaInstant("2026-12-11", "09:00");
    expect(at.toISOString()).toBe("2026-12-11T08:00:00.000Z");
    expect(luandaParts(at)).toEqual({ date: "2026-12-11", time: "09:00" });
    expect(luandaParts(luandaInstant("2026-12-31", "23:30"))).toEqual({ date: "2026-12-31", time: "23:30" });
    expect(addMinutes("09:00", 150)).toBe("11:30");
    expect(addMinutes("23:00", 90)).toBeNull();
  });

  it("compares rooms without case or spacing", () => {
    expect(sameRoom("Sala B-12", "sala b-12")).toBe(true);
    expect(sameRoom(null, null)).toBe(false);
  });
});
