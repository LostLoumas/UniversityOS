import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { clearFailures, minutesBlocked, recordFailure, throttleKey, WINDOW_MS } from "./throttle";

describe("throttling failed attempts", () => {
  const t0 = new Date("2026-12-04T10:00:00Z");
  const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);

  it("blocks a key after its limit, for the window after the last failure", async () => {
    const key = throttleKey("teste", "a@exemplo.ao", 3);
    expect(await minutesBlocked([key], t0)).toBe(0);
    expect(await recordFailure([key], at(0))).toBe(1);
    expect(await recordFailure([key], at(1))).toBe(2);
    expect(await minutesBlocked([key], at(2))).toBe(0);
    expect(await recordFailure([key], at(2))).toBe(3);
    expect(await minutesBlocked([key], at(2))).toBe(WINDOW_MS / 60_000);
    expect(await minutesBlocked([key], at(10))).toBe(7);
    expect(await minutesBlocked([key], at(17))).toBe(0);
  });

  it("counts only failures inside the window", async () => {
    const key = throttleKey("teste", "janela", 2);
    await recordFailure([key], at(0));
    await recordFailure([key], at(20)); // the first is outside the window by now
    expect(await minutesBlocked([key], at(20))).toBe(0);
  });

  it("keeps keys apart and blocks when any key is over its limit", async () => {
    const account = throttleKey("teste", "b@exemplo.ao", 5);
    const ip = throttleKey("teste-ip", "10.0.0.1", 2);
    const other = throttleKey("teste", "c@exemplo.ao", 5);
    await recordFailure([account, ip], at(0));
    await recordFailure([other, ip], at(1));
    expect(await minutesBlocked([account], at(1))).toBe(0);
    expect(await minutesBlocked([other, ip], at(1))).toBeGreaterThan(0);
  });

  it("forgets a key's failures when cleared", async () => {
    const key = throttleKey("teste", "d@exemplo.ao", 1);
    await recordFailure([key], at(0));
    expect(await minutesBlocked([key], at(0))).toBeGreaterThan(0);
    await clearFailures(key);
    expect(await minutesBlocked([key], at(0))).toBe(0);
  });

  it("stores hashes, never the email or address, and drops rows older than a day", async () => {
    const db = await getDb();
    const key = throttleKey("teste", "e@exemplo.ao", 5);
    await recordFailure([key], at(0));
    const rows = await db.select().from(schema.authAttempts);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.keyHash))).toBe(true);
    await recordFailure([key], at(60 * 25));
    const left = await db.select().from(schema.authAttempts);
    expect(left.every((r) => r.createdAt.getTime() > at(60).getTime())).toBe(true);
  });
});
