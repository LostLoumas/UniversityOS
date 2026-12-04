import { describe, expect, it } from "vitest";
import { academicHomeFor, can, cleanGrants, effectivePermissions, GRANTABLE, homeFor, PERMISSIONS, SCOPABLE, tesourariaHomeFor } from "./permissions";

/** The Tesouraria permissions, on top of the existing role + grants + scope model. */
describe("Tesouraria permissions", () => {
  const cashier = { role: "finance" as const };
  const head = { role: "finance" as const, grants: ["pagamentos.anular", "facturas.anular"] };
  const faculty = { scopeFacultyId: "11111111-1111-1111-1111-111111111111" };

  it("let every cashier record payments and see reports, but not reverse or cancel", () => {
    expect(can(cashier, "pagamentos.registar")).toBe(true);
    expect(can(cashier, "tesouraria.relatorios")).toBe(true);
    expect(can(cashier, "propinas.editar")).toBe(true);
    expect(can(cashier, "pagamentos.anular")).toBe(false);
    expect(can(cashier, "facturas.anular")).toBe(false);
  });

  it("can be granted individually, e.g. to the head of the Tesouraria", () => {
    expect(GRANTABLE).toEqual(expect.arrayContaining(["pagamentos.anular", "facturas.anular", "pagamentos.registar"]));
    expect(cleanGrants("finance", ["pagamentos.anular", "facturas.anular", "pagamentos.registar"])).toEqual([
      "pagamentos.anular",
      "facturas.anular",
    ]);
    expect(can(head, "pagamentos.anular")).toBe(true);
    expect(can(head, "facturas.anular")).toBe(true);
  });

  it("are held by the administrator and by nobody else by default", () => {
    expect(can({ role: "institution_admin" }, "pagamentos.anular")).toBe(true);
    for (const role of ["academic_admin", "lecturer", "student"] as const) {
      expect(can({ role }, "pagamentos.registar")).toBe(false);
    }
    // A student can never hold staff permissions, even through grants.
    expect(can({ role: "student", grants: ["pagamentos.registar"] }, "pagamentos.registar")).toBe(false);
  });

  it("still apply inside a faculty or course scope", () => {
    for (const p of ["pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios"] as const) {
      expect(SCOPABLE).toContain(p);
    }
    expect(effectivePermissions({ ...head, ...faculty })).toEqual(
      expect.arrayContaining(["pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios"]),
    );
  });

  it("are listed together on the permission screens", () => {
    const tesouraria = Object.entries(PERMISSIONS)
      .filter(([, d]) => d.group === "Tesouraria")
      .map(([p]) => p);
    expect(tesouraria).toEqual(["propinas.editar", "pagamentos.registar", "pagamentos.anular", "facturas.anular", "tesouraria.relatorios"]);
  });

  it("open the Tesouraria area", () => {
    expect(homeFor(cashier)).toBe("/tesouraria");
    expect(tesourariaHomeFor({ role: "academic_admin", grants: ["tesouraria.relatorios"] })).toBe("/tesouraria/dividas");
    expect(tesourariaHomeFor({ role: "academic_admin" })).toBeNull();
    expect(tesourariaHomeFor({ role: "institution_admin" })).toBe("/tesouraria");
  });
});

/** The attendance permissions. Taking the roll is not a permission: it belongs to the docente assigned to the discipline. */
describe("Presenças permissions", () => {
  it("are held by the Secretaria académica and the administrator by default", () => {
    for (const p of ["presencas.consultar", "presencas.gerir"] as const) {
      expect(can({ role: "academic_admin" }, p)).toBe(true);
      expect(can({ role: "institution_admin" }, p)).toBe(true);
      expect(can({ role: "lecturer" }, p)).toBe(false);
      expect(can({ role: "finance" }, p)).toBe(false);
      expect(can({ role: "student", grants: [p] }, p)).toBe(false);
    }
  });

  it("can be granted individually and work inside a faculty or course", () => {
    expect(GRANTABLE).toEqual(expect.arrayContaining(["presencas.consultar", "presencas.gerir"]));
    expect(SCOPABLE).toEqual(expect.arrayContaining(["presencas.consultar", "presencas.gerir"]));
    expect(can({ role: "academic_admin", scopeCourseId: "11111111-1111-1111-1111-111111111111" }, "presencas.gerir")).toBe(true);
  });

  it("open the attendance pages for someone who holds nothing else in the academic area", () => {
    expect(academicHomeFor({ role: "finance", grants: ["presencas.consultar"] })).toBe("/academico/presencas");
    expect(academicHomeFor({ role: "academic_admin" })).toBe("/academico");
  });
});
