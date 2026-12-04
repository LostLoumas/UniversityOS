import "server-only";
import { createHash } from "node:crypto";
import { and, count, eq, gt, inArray, lt, max } from "drizzle-orm";
import { getDb, schema as s } from "@/db";

/**
 * Throttling of failed sign-ins, activations and receipt checks. After `limit` failures for a
 * key within the window, that key is refused until the window has passed
 * since its last failure. Keys are stored hashed.
 */
export const WINDOW_MS = 15 * 60 * 1000;

export const LIMITS = {
  /** Wrong passwords for one email (whether or not the account exists). */
  account: 5,
  /** Wrong passwords from one IP address, across all emails. */
  signInIp: 20,
  /** Wrong activation details from one IP address. */
  activationIp: 10,
  /** Unknown receipt verification codes from one IP address. */
  verifyIp: 20,
} as const;

export type ThrottleKey = { hash: string; limit: number };

export function throttleKey(kind: string, value: string, limit: number): ThrottleKey {
  return { hash: createHash("sha256").update(`${kind}:${value}`).digest("hex"), limit };
}

/** Minutes until these keys may try again; 0 when none of them is blocked. */
export async function minutesBlocked(keys: ThrottleKey[], now = new Date()): Promise<number> {
  if (keys.length === 0) return 0;
  const db = await getDb();
  const rows = await db
    .select({ hash: s.authAttempts.keyHash, n: count(), last: max(s.authAttempts.createdAt) })
    .from(s.authAttempts)
    .where(
      and(
        inArray(
          s.authAttempts.keyHash,
          keys.map((k) => k.hash),
        ),
        gt(s.authAttempts.createdAt, new Date(now.getTime() - WINDOW_MS)),
      ),
    )
    .groupBy(s.authAttempts.keyHash);

  let until = 0;
  for (const row of rows) {
    const key = keys.find((k) => k.hash === row.hash);
    if (key && row.n >= key.limit && row.last) until = Math.max(until, new Date(row.last).getTime() + WINDOW_MS);
  }
  return until > now.getTime() ? Math.ceil((until - now.getTime()) / 60_000) : 0;
}

/** Record a failure for each key. Returns how many failures the first key now has in the window. */
export async function recordFailure(keys: ThrottleKey[], now = new Date()): Promise<number> {
  if (keys.length === 0) return 0;
  const db = await getDb();
  await db.insert(s.authAttempts).values(keys.map((k) => ({ keyHash: k.hash, createdAt: now })));
  // Keep the table small: nothing older than a day is ever needed.
  await db.delete(s.authAttempts).where(lt(s.authAttempts.createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)));
  const [row] = await db
    .select({ n: count() })
    .from(s.authAttempts)
    .where(and(eq(s.authAttempts.keyHash, keys[0].hash), gt(s.authAttempts.createdAt, new Date(now.getTime() - WINDOW_MS))));
  return row?.n ?? 0;
}

/** Forget the failures of a key, e.g. after a successful sign-in. */
export async function clearFailures(key: ThrottleKey) {
  const db = await getDb();
  await db.delete(s.authAttempts).where(eq(s.authAttempts.keyHash, key.hash));
}
