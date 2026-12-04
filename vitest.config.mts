import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "test/empty.ts"),
    },
  },
  test: {
    env: { PGLITE_DIR: "memory://", SEED_DEMO: "true" },
    testTimeout: 30_000,
    // Each file seeds its own in-memory database in its first hook; with every
    // file doing that at once, 10 s (the default) is too short on a busy machine.
    hookTimeout: 60_000,
  },
});
