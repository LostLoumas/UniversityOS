/** What is reported about a server error: enough to find it, nothing personal. */
export function errorReport(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string },
  now = new Date(),
) {
  const e = err instanceof Error ? err : null;
  return {
    level: "error",
    at: now.toISOString(),
    message: e?.message ?? String(err),
    name: e?.name ?? "Error",
    digest: typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : undefined,
    stack: e?.stack?.split("\n").slice(0, 8).join("\n"),
    method: request.method,
    path: request.path.split("?")[0],
    route: context.routePath,
    routeType: context.routeType,
    release: process.env.RELEASE ?? undefined,
  };
}
