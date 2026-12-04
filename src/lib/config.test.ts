import { describe, expect, it } from "vitest";
import { assertProductionConfig, demoMode, migrateOnStart, productionConfigProblems } from "./config";

/** Production must never fall back to the demo university. */
describe("deployment configuration", () => {
  const prod = { NODE_ENV: "production" };
  const real = { ...prod, DATABASE_URL: "postgres://db/universityos", PUBLIC_URL: "https://portal.universidade.ao" };

  it("offers the demo in development without a database, never in production unless asked", () => {
    expect(demoMode({ NODE_ENV: "development" })).toBe(true);
    expect(demoMode({ NODE_ENV: "development", DATABASE_URL: "postgres://x" })).toBe(false);
    expect(demoMode(prod)).toBe(false);
    expect(demoMode(real)).toBe(false);
    expect(demoMode({ ...prod, DEMO_MODE: "true" })).toBe(true);
  });

  it("refuses production without DATABASE_URL or PUBLIC_URL", () => {
    expect(productionConfigProblems(prod)).toHaveLength(2);
    expect(productionConfigProblems({ ...real, DATABASE_URL: undefined })).toEqual([expect.stringContaining("DATABASE_URL")]);
    expect(productionConfigProblems({ ...real, PUBLIC_URL: undefined })).toEqual([expect.stringContaining("PUBLIC_URL")]);
    expect(() => assertProductionConfig(prod)).toThrow(/cannot start in production/);
  });

  it("accepts a complete production setup, a demonstration server, development and the build", () => {
    expect(() => assertProductionConfig(real)).not.toThrow();
    expect(() => assertProductionConfig({ ...prod, DEMO_MODE: "true" })).not.toThrow();
    expect(() => assertProductionConfig({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertProductionConfig({ ...prod, NEXT_PHASE: "phase-production-build" })).not.toThrow();
  });

  it("migrates PostgreSQL in production only as a deploy step, unless told to", () => {
    expect(migrateOnStart({ NODE_ENV: "production" })).toBe(true); // embedded demo database
    expect(migrateOnStart(real)).toBe(false);
    expect(migrateOnStart({ ...real, MIGRATE_ON_START: "true" })).toBe(true);
    expect(migrateOnStart({ NODE_ENV: "development", DATABASE_URL: "postgres://x" })).toBe(true);
  });
});
