import type { Instrumentation } from "next";

/** Runs once when the server starts: refuse to serve a misconfigured production portal. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionConfig } = await import("./lib/config");
    assertProductionConfig();
  }
}

/**
 * Every server error: one JSON line on stderr (for the host's log collector)
 * and, when ERROR_REPORT_URL is set, a POST of the same record to it (an
 * error-tracking service's ingestion webhook). Request headers, cookies and
 * the query string are never included: they may carry sessions or personal data.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const { errorReport } = await import("./lib/error-report");
  const report = errorReport(err, request, context);
  console.error(JSON.stringify(report));
  const url = process.env.ERROR_REPORT_URL;
  if (url) {
    try {
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Reporting must never turn one error into two.
    }
  }
};
