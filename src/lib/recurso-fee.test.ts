import { describe, expect, it } from "vitest";
import {
  especialFeeCents,
  exemptionReason,
  feeOwed,
  parseRecursoFee,
  recursoFeeCents,
  recursoFeeDueDate,
  recursoFeeState,
  resitFeeFor,
  resitFeeRequired,
  withdrawalReason,
} from "./recurso-fee";

describe("taxa de recurso", () => {
  it("is none until the administrator sets it", () => {
    expect(recursoFeeCents(undefined)).toBe(0);
    expect(recursoFeeCents({})).toBe(0);
    expect(recursoFeeCents({ recursoFeeCents: 2_500_00 })).toBe(2_500_00);
  });

  it("is typed in kwanzas, empty or 0 for none, up to 1 000 000 Kz", () => {
    expect(parseRecursoFee("")).toBe(0);
    expect(parseRecursoFee("0")).toBe(0);
    expect(parseRecursoFee("2 500,00")).toBe(2_500_00);
    expect(parseRecursoFee("2.500")).toBe(2_500_00);
    expect(parseRecursoFee("2500 Kz")).toBe(2_500_00);
    expect(parseRecursoFee("1 000 000")).toBe(100_000_000);
    expect(parseRecursoFee("1 000 000,01")).toBeNull();
    expect(parseRecursoFee("-5")).toBeNull();
    expect(parseRecursoFee("dois mil")).toBeNull();
  });

  it("is due in a week, or the day before the exam if sooner, never before today", () => {
    expect(recursoFeeDueDate("2026-12-05", null)).toBe("2026-12-12");
    expect(recursoFeeDueDate("2026-12-05", "2026-12-20")).toBe("2026-12-12");
    expect(recursoFeeDueDate("2026-12-05", "2026-12-09")).toBe("2026-12-08");
    expect(recursoFeeDueDate("2026-12-05", "2026-12-06")).toBe("2026-12-05");
    expect(recursoFeeDueDate("2026-12-05", "2026-12-05")).toBe("2026-12-05");
    expect(recursoFeeDueDate("2026-12-30", null)).toBe("2027-01-06");
  });

  it("stands as paid, owed, late or cancelled, from its charge", () => {
    expect(recursoFeeState({ status: "paga", dueDate: "2026-12-01" }, "2026-12-05")).toBe("paga");
    expect(recursoFeeState({ status: "anulada", dueDate: "2026-12-01" }, "2026-12-05")).toBe("anulada");
    expect(recursoFeeState({ status: "pendente", dueDate: "2026-12-05" }, "2026-12-05")).toBe("por_pagar");
    expect(recursoFeeState({ status: "parcial", dueDate: "2026-12-04" }, "2026-12-05")).toBe("em_atraso");
    expect(feeOwed("por_pagar") && feeOwed("em_atraso")).toBe(true);
    expect(feeOwed("paga") || feeOwed("anulada")).toBe(false);
  });

  it("is the course's own when its fee plan sets one (0 included), else the university's", () => {
    const settings = { recursoFeeCents: 2_500_00, especialFeeCents: 2_000_00 };
    expect(especialFeeCents(settings)).toBe(2_000_00);
    expect(resitFeeFor("recurso", settings, null)).toBe(2_500_00);
    expect(resitFeeFor("especial", settings, { recursoFeeCents: null, especialFeeCents: null })).toBe(2_000_00);
    expect(resitFeeFor("recurso", settings, { recursoFeeCents: 0, especialFeeCents: 1_500_00 })).toBe(0);
    expect(resitFeeFor("especial", settings, { recursoFeeCents: 0, especialFeeCents: 1_500_00 })).toBe(1_500_00);
    expect(resitFeeFor("especial", {}, null)).toBe(0);
  });

  it("is required before the exam only when the university says so", () => {
    expect(resitFeeRequired(undefined)).toBe(false);
    expect(resitFeeRequired({ resitFeeRequired: true })).toBe(true);
  });

  it("takes a Secretaria's withdrawal reason of 5 to 300 characters, tidied", () => {
    expect(withdrawalReason("  Pediu   na Secretaria ")).toEqual({ value: "Pediu na Secretaria" });
    expect(withdrawalReason("não")).toHaveProperty("error");
    expect(withdrawalReason("x".repeat(301))).toHaveProperty("error");
    expect(withdrawalReason("x".repeat(300))).toEqual({ value: "x".repeat(300) });
  });

  it("is waived (isenta) when the Secretaria cancelled it with a reason, and owed no more", () => {
    expect(recursoFeeState({ status: "anulada", dueDate: "2026-12-01" }, "2026-12-05", true)).toBe("isenta");
    expect(recursoFeeState({ status: "pendente", dueDate: "2026-12-10" }, "2026-12-05", true)).toBe("por_pagar"); // only a cancelled charge
    expect(feeOwed("isenta")).toBe(false);
    expect(exemptionReason(" Bolseiro  da instituição ")).toEqual({ value: "Bolseiro da instituição" });
    expect(exemptionReason("sim")).toEqual({ error: expect.stringMatching(/motivo da isenção/) });
    expect(exemptionReason("x".repeat(301))).toEqual({ error: "O motivo tem no máximo 300 caracteres." });
  });
});
