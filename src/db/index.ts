import "server-only";
import path from "node:path";
import * as schema from "./schema";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

/**
 * Database connection.
 *
 * - With `DATABASE_URL` set, connects to PostgreSQL (production).
 * - Without it, runs an embedded PostgreSQL (PGlite) stored in `.data/pglite`,
 *   so the project runs locally with no database server to install.
 *
 * Migrations run on first use; an empty database is seeded with demo data.
 */
async function connect(): Promise<DB> {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const db = drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), {
      schema,
    });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    return db as unknown as DB;
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dataDir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
  if (!dataDir.startsWith("memory://")) {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.dirname(dataDir), { recursive: true });
  }
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });

  const existing = await db.select({ id: schema.institutions.id }).from(schema.institutions).limit(1);
  if (existing.length === 0 && process.env.SEED_DEMO !== "false") {
    const { seed } = await import("./seed");
    await seed(db as unknown as DB);
  }
  return db as unknown as DB;
}

const globalForDb = globalThis as unknown as { __universityDb?: Promise<DB> };

export function getDb(): Promise<DB> {
  globalForDb.__universityDb ??= connect().catch((err) => {
    globalForDb.__universityDb = undefined;
    throw err;
  });
  return globalForDb.__universityDb;
}

export { schema };
