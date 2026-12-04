import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests of the critical paths (`npm run test:e2e`). They run against
 * a production build (`next build` first) serving a fresh demo university:
 * the database below is deleted before the server starts.
 */
const PORT = 3100;
const DB = ".data/pglite-e2e";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  // One database shared by every test, in order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    // Locally the installed Chrome; in CI the Chromium that `playwright install` fetches.
    channel: process.env.CI ? undefined : "chrome",
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "pt-AO",
    timezoneId: "Africa/Luanda",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `node -e "require('fs').rmSync('${DB}',{recursive:true,force:true})" && npx next start -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/verificar`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PGLITE_DIR: DB, DEMO_MODE: "true" },
  },
});
