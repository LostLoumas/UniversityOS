import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";

/** Folder of the SQL migrations and their journal. */
export const MIGRATIONS = path.join(process.cwd(), "drizzle");

type JournalEntry = { idx: number; tag: string; when: number };

/** The newest migration on disk, e.g. { tag: "0020_resit_rule", when: 1764… }. */
export function latestMigration(): JournalEntry | null {
  try {
    const journal = JSON.parse(readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] };
    return journal.entries.at(-1) ?? null;
  } catch {
    return null;
  }
}

type Executor = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Whether the database has every migration on disk. Drizzle records each
 * applied migration with the journal's timestamp in `drizzle.__drizzle_migrations`.
 */
export async function migrationStatus(db: Executor) {
  const expected = latestMigration();
  let applied: number | null = null;
  try {
    const result = (await db.execute(sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`)) as { rows: { at: string | null }[] };
    applied = result.rows[0]?.at ? Number(result.rows[0].at) : null;
  } catch {
    applied = null; // no migrations table: nothing applied yet
  }
  return {
    expected: expected?.tag ?? null,
    upToDate: expected === null || (applied !== null && applied >= expected.when),
  };
}
