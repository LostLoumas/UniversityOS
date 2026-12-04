import { describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { latestMigration, migrationStatus } from "./migrations";

describe("migration check", () => {
  it("reports a migrated database as up to date with the newest migration on disk", async () => {
    const db = await getDb();
    const status = await migrationStatus(db);
    expect(status).toEqual({ expected: latestMigration()?.tag, upToDate: true });
  });

  it("reports a database that is behind, or was never migrated", async () => {
    const latest = latestMigration()!;
    const behind = { execute: async () => ({ rows: [{ at: String(latest.when - 1) }] }) };
    expect((await migrationStatus(behind)).upToDate).toBe(false);
    const empty = { execute: async () => Promise.reject(new Error('relation "drizzle.__drizzle_migrations" does not exist')) };
    expect((await migrationStatus(empty)).upToDate).toBe(false);
  });
});
