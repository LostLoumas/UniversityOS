import { describe, expect, it } from "vitest";
import { homeFor } from "./permissions";
import { AREA_BASE, homeArea, mayEnterArea } from "./staff-areas";

describe("staff areas", () => {
  it("lets each role into the areas where it has pages", () => {
    expect(mayEnterArea({ role: "lecturer" }, "docente")).toBe(true);
    expect(mayEnterArea({ role: "lecturer" }, "admin")).toBe(false);
    expect(mayEnterArea({ role: "academic_admin" }, "docente")).toBe(false);
    expect(mayEnterArea({ role: "academic_admin" }, "academico")).toBe(true);
    expect(mayEnterArea({ role: "institution_admin" }, "admin")).toBe(true);
    expect(mayEnterArea({ role: "finance" }, "tesouraria")).toBe(true);
    // A grant opens another area's pages.
    expect(mayEnterArea({ role: "lecturer", grants: ["pautas.validar"] }, "academico")).toBe(true);
  });

  it("finds the area someone lands in, and they may enter it", () => {
    for (const role of ["lecturer", "academic_admin", "institution_admin", "finance"] as const) {
      const area = homeArea({ role });
      expect(area).not.toBeNull();
      expect(homeFor({ role }).startsWith(AREA_BASE[area!])).toBe(true);
      expect(mayEnterArea({ role }, area!)).toBe(true);
    }
    expect(homeArea({ role: "student" })).toBeNull();
  });
});
