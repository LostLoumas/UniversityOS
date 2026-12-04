// Applies the pending database migrations (drizzle/*.sql) to the PostgreSQL
// database in DATABASE_URL. Run it once per deploy, before starting the new
// version: `npm run db:migrate`. Uses only the app's runtime dependencies.
import path from "node:path";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set: nothing to migrate. (The embedded demo database migrates itself.)");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const started = Date.now();
  await migrate(drizzle(pool), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  console.log(`Migrations applied in ${Date.now() - started} ms.`);
} catch (err) {
  console.error("Migration failed; the database was left at the last migration that completed.");
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
