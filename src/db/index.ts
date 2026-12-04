import "server-only";
import path from "node:path";
import * as schema from "./schema";
import { assertProductionConfig, migrateOnStart } from "@/lib/config";
import { latestMigration, migrationStatus, MIGRATIONS } from "./migrations";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Database connection.
 *
 * - With `DATABASE_URL` set, connects to PostgreSQL (production).
 * - Without it, runs an embedded PostgreSQL (PGlite) stored in `.data/pglite`,
 *   so the project runs locally with no database server to install.
 *
 * The embedded database migrates on first use and an empty one is seeded with
 * demo data; it is only allowed in production with DEMO_MODE=true (see
 * `assertProductionConfig`). PostgreSQL in production is migrated by the
 * deploy (`npm run db:migrate`): the app refuses to start on a database that
 * is behind, unless MIGRATE_ON_START=true (see `migrateOnStart`).
 */
async function connect(): Promise<DB> {
  // A production portal without its database would otherwise run on the demo
  // university with published demo accounts.
  assertProductionConfig();
  if (process.env.DATABASE_URL) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const db = drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), {
      schema,
    });
    if (migrateOnStart()) {
      await migrate(db, { migrationsFolder: MIGRATIONS });
    } else {
      const status = await migrationStatus(db);
      if (!status.upToDate) {
        throw new Error(
          `UniversityOS cannot start: the database is missing migrations (latest is ${status.expected}). Run \`npm run db:migrate\` as part of the deploy, then start the app.`,
        );
      }
    }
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
  if (process.env.SEED_DEMO !== "false") {
    const { seed, topUpDemo } = await import("./seed");
    if (existing.length === 0) await seed(db as unknown as DB);
    else await topUpDemo(db as unknown as DB);
  }
  return db as unknown as DB;
}

/**
 * Bump when the demo data gains something an existing demo database needs
 * (see `topUpDemo`): a running `next dev` then applies it without a restart.
 */
const DEMO_REVISION = "rooms-3";

const globalForDb = globalThis as unknown as { __universityDb?: Promise<DB>; __universityDbMigrations?: string };

export function getDb(): Promise<DB> {
  // The connection outlives hot reloads in development. When a new migration
  // appears while `next dev` is running, reconnect so it is applied, instead
  // of running new code against the old tables. A new DEMO_REVISION does the
  // same for the demo data.
  if (process.env.NODE_ENV !== "production") {
    const latest = `${latestMigration()?.tag ?? ""}+${DEMO_REVISION}`;
    if (globalForDb.__universityDbMigrations !== latest) {
      globalForDb.__universityDbMigrations = latest;
      const previous = globalForDb.__universityDb;
      globalForDb.__universityDb = undefined;
      if (previous) {
        globalForDb.__universityDb = previous.then(async (db) => {
          if (process.env.DATABASE_URL) {
            const { migrate } = await import("drizzle-orm/node-postgres/migrator");
            await migrate(db as never, { migrationsFolder: MIGRATIONS });
          } else {
            const { migrate } = await import("drizzle-orm/pglite/migrator");
            await migrate(db as never, { migrationsFolder: MIGRATIONS });
            if (process.env.SEED_DEMO !== "false") {
              const { topUpDemo } = await import("./seed");
              await topUpDemo(db);
            }
          }
          return db;
        });
      }
    }
  }
  globalForDb.__universityDb ??= connect().catch((err) => {
    globalForDb.__universityDb = undefined;
    throw err;
  });
  return globalForDb.__universityDb;
}

export { schema };
