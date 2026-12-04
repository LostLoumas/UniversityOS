import { describe, expect, it } from "vitest";
import { errorReport } from "./error-report";

describe("error reports", () => {
  it("keep the route and message but drop the query string", () => {
    const err = Object.assign(new Error("ligação recusada"), { digest: "123" });
    const r = errorReport(
      err,
      { path: "/academico/estudantes?q=Edv%C3%A2nia", method: "GET" },
      { routePath: "/academico/estudantes", routeType: "render" },
      new Date("2026-12-04T10:00:00Z"),
    );
    expect(r).toMatchObject({ message: "ligação recusada", digest: "123", path: "/academico/estudantes", route: "/academico/estudantes", at: "2026-12-04T10:00:00.000Z" });
    expect(JSON.stringify(r)).not.toContain("Edv");
  });

  it("accept anything thrown", () => {
    expect(errorReport("texto", { path: "/", method: "POST" }, { routePath: "/", routeType: "action" }).message).toBe("texto");
  });
});
