import { describe, expect, it } from "vitest";
import {
  addMinutes,
  cleanRoom,
  invigilatorsNeeded,
  luandaInstant,
  luandaParts,
  overfull,
  overlaps,
  parseExam,
  parseRoom,
  parseSlot,
  parseUnavailability,
  roomOption,
  studentsPerInvigilator,
  type RoomInput,
} from "./timetable";

const ROOM = "0b0e1c4a-5d7e-4f3a-9a1b-2c3d4e5f6a7b";

describe("timetable rules", () => {
  it("treats touching lessons as not overlapping", () => {
    expect(overlaps("08:00", "09:30", "09:30", "11:00")).toBe(false);
    expect(overlaps("08:00", "09:30", "09:00", "10:00")).toBe(true);
    expect(overlaps("10:00", "11:00", "08:00", "12:00")).toBe(true);
  });

  it("checks a weekly lesson", () => {
    expect(parseSlot({ weekday: "2", startsAt: "8:00", endsAt: "09h30", roomId: ` ${ROOM} `, kind: "teorica" })).toEqual({
      slot: { weekday: 2, startsAt: "08:00", endsAt: "09:30", roomId: ROOM, kind: "teorica" },
    });
    expect(parseSlot({ weekday: "2", startsAt: "08:00", endsAt: "09:30", roomId: "", kind: "pratica" })).toMatchObject({ slot: { roomId: null } });
    const bad = parseSlot({ weekday: "7", startsAt: "10:00", endsAt: "09:00", roomId: "Sala B-12", kind: "seminario" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["endsAt", "kind", "roomId", "weekday"]);
    const late = parseSlot({ weekday: "1", startsAt: "22:30", endsAt: "23:30", roomId: "", kind: "pratica" });
    expect("errors" in late && late.errors.startsAt).toMatch(/ntre as 06:00 e as 23:00/);
  });

  it("checks a test or exam, in DD/MM/AAAA or ISO", () => {
    const ok = parseExam({ kind: "frequencia", epoch: "normal", date: "11/12/2026", time: "09:00", duration: "120", roomId: ROOM });
    expect(ok).toEqual({ exam: { kind: "frequencia", epoch: "normal", date: "2026-12-11", time: "09:00", durationMinutes: 120, roomId: ROOM } });
    expect(parseExam({ kind: "exame", epoch: "recurso", date: "2027-02-10", time: "14:00", duration: "90", roomId: "" })).toMatchObject({
      exam: { date: "2027-02-10", roomId: null },
    });
    const bad = parseExam({ kind: "oral", epoch: "x", date: "31/02/2027", time: "25:00", duration: "10", roomId: "" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["date", "duration", "epoch", "kind", "time"]);
    const tooLate = parseExam({ kind: "exame", epoch: "normal", date: "2027-02-10", time: "21:30", duration: "120", roomId: "" });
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

  it("checks a room's name and seats", () => {
    expect(cleanRoom("  Sala   B-12 ")).toBe("Sala B-12");
    const r = (o: Partial<RoomInput>): RoomInput => ({ name: "Sala 1", capacity: "30", kind: "sala", building: "", facultyId: "", equipment: [], ...o });
    expect(parseRoom(r({ name: " Lab.  Informática 3 ", capacity: "24", kind: "laboratorio", building: " Bloco  D ", equipment: ["projector", "computadores"] }))).toEqual({
      // Equipment in the list's order, whatever order it came in.
      room: { name: "Lab. Informática 3", capacity: 24, kind: "laboratorio", building: "Bloco D", facultyId: null, equipment: ["projector", "computadores"] },
    });
    const bad = parseRoom(r({ name: "A", capacity: "0", kind: "piscina", building: "x".repeat(61), facultyId: "fe", equipment: ["piano"] }));
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["building", "capacity", "equipment", "facultyId", "kind", "name"]);
    expect("errors" in parseRoom(r({ capacity: "" }))).toBe(true);
    expect("errors" in parseRoom(r({ capacity: "12.5" }))).toBe(true);
    expect(roomOption({ name: "Sala B-12", capacity: 40 })).toBe("Sala B-12 · 40 lugares");
    expect(roomOption({ name: "Sala B-12", capacity: 40, building: "Bloco B" })).toBe("Sala B-12 (Bloco B) · 40 lugares");
    expect(roomOption({ name: "Sala B-12", capacity: null })).toBe("Sala B-12 · lugares por indicar");
    expect(overfull(40, 41)).toBe(true);
    expect(overfull(40, 40)).toBe(false);
    expect(overfull(null, 500)).toBe(false);
    // One person watching for every 40 students by default; the docente counts.
    expect(studentsPerInvigilator({})).toBe(40);
    expect(studentsPerInvigilator({ studentsPerInvigilator: 0 })).toBe(0);
    expect(invigilatorsNeeded(40, 40)).toBe(1);
    expect(invigilatorsNeeded(41, 40)).toBe(2);
    expect(invigilatorsNeeded(100, 0)).toBe(0);
    expect(invigilatorsNeeded(0, 40)).toBe(0);
  });

  it("checks a time the docente can't teach", () => {
    const base = { weekday: "2", startsAt: "08:00", endsAt: "12:00", note: "", semesterId: "", onDate: "" };
    expect(parseUnavailability({ ...base, note: "  Aulas noutra  instituição " })).toEqual({
      period: { weekday: 2, startsAt: "08:00", endsAt: "12:00", note: "Aulas noutra instituição", semesterId: null, onDate: null },
    });
    const sem = "0b6f5c1e-8a7d-4c3b-9e2f-1a2b3c4d5e6f";
    expect(parseUnavailability({ ...base, weekday: "5", semesterId: sem })).toMatchObject({ period: { note: null, semesterId: sem } });
    const bad = parseUnavailability({ ...base, weekday: "0", startsAt: "12:00", endsAt: "08:00", note: "x".repeat(121), semesterId: "2.º" });
    expect("errors" in bad && Object.keys(bad.errors).sort()).toEqual(["endsAt", "note", "semesterId", "weekday"]);
    // A single day: the weekday is the date's (14/01/2030 is a Monday), and no semester applies.
    expect(parseUnavailability({ ...base, weekday: "4", semesterId: sem, onDate: "14/01/2030" })).toEqual({
      period: { weekday: 1, startsAt: "08:00", endsAt: "12:00", note: null, semesterId: null, onDate: "2030-01-14" },
    });
    expect(parseUnavailability({ ...base, onDate: "2030-01-13" })).toMatchObject({ errors: { onDate: expect.stringMatching(/domingo/) } });
    expect(parseUnavailability({ ...base, onDate: "31/02/2030" })).toMatchObject({ errors: { onDate: expect.any(String) } });
  });
});
