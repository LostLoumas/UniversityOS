/** Runs once when the server starts: refuse to serve a misconfigured production portal. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionConfig } = await import("./lib/config");
    assertProductionConfig();
  }
}
