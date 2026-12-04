/**
 * Deployment settings that decide whether this is a demonstration or a real
 * university's portal. Read at request time, never baked in at build time.
 */

type Env = Record<string, string | undefined>;

const isBuild = (env: Env) => env.NEXT_PHASE === "phase-production-build";

/**
 * Demo mode: the embedded database is seeded with the demo university and the
 * sign-in page offers its accounts. On by default in development without
 * `DATABASE_URL`; in production only with `DEMO_MODE=true`.
 */
export function demoMode(env: Env = process.env) {
  if (env.DEMO_MODE === "true") return true;
  if (env.NODE_ENV === "production") return false;
  return !env.DATABASE_URL;
}

/**
 * The university this deployment serves. One per deployment for now; with
 * several, it would come from the request host.
 */
export function tenantSlug(env: Env = process.env) {
  return env.DEFAULT_TENANT_SLUG ?? "palanca";
}

/** What is missing for a real (non-demo) production deployment. Empty when fine. */
export function productionConfigProblems(env: Env = process.env): string[] {
  if (env.NODE_ENV !== "production" || isBuild(env) || demoMode(env)) return [];
  const problems: string[] = [];
  if (!env.DATABASE_URL) {
    problems.push(
      "DATABASE_URL is not set. A production portal needs PostgreSQL; set DEMO_MODE=true only on a demonstration server.",
    );
  }
  if (!env.PUBLIC_URL) {
    problems.push("PUBLIC_URL is not set. It is the portal's address printed on activation slips, e.g. https://portal.universidade.ao.");
  }
  return problems;
}

/** Refuse to run a production portal that would fall back to demo data. */
export function assertProductionConfig(env: Env = process.env) {
  const problems = productionConfigProblems(env);
  if (problems.length) {
    throw new Error(`UniversityOS cannot start in production:\n- ${problems.join("\n- ")}`);
  }
}

/**
 * Whether the app applies pending migrations itself when it connects. On the
 * embedded demo database always; on PostgreSQL in development, or in
 * production only with MIGRATE_ON_START=true. Otherwise migrations are a
 * deploy step (`npm run db:migrate`) and the app only checks they were run,
 * so several instances starting together never race to change the tables.
 */
export function migrateOnStart(env: Env = process.env) {
  if (!env.DATABASE_URL) return true;
  if (env.MIGRATE_ON_START === "true") return true;
  return env.NODE_ENV !== "production";
}
