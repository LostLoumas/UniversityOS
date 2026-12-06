import { describe, expect, it } from "vitest";
import { fullPaymentKinds, kzInput, maskHolderName, needsReference, paidInFullOnly, parseKz } from "./finance";

describe("amounts typed at the counter", () => {
  it("reads kwanzas written the Angolan way and plainly", () => {
    expect(parseKz("48 500,00")).toBe(48_500_00);
    expect(parseKz("48 500,00 Kz")).toBe(48_500_00);
    expect(parseKz("48.500,50")).toBe(48_500_50);
    expect(parseKz("48500")).toBe(48_500_00);
    expect(parseKz("48500.5")).toBe(48_500_50);
    expect(parseKz("48.500")).toBe(48_500_00); // thousands, not 48,5
    expect(parseKz("1.250.000")).toBe(1_250_000_00);
    expect(parseKz("0,99")).toBe(99);
  });

  it("refuses what isn't an amount", () => {
    for (const bad of ["", "abc", "-100", "48,500,00", "1,234", "48 500,001", "1e5"]) expect(parseKz(bad), bad).toBeNull();
  });

  it("writes cents back as an editable amount", () => {
    expect(kzInput(48_500_00)).toBe("48 500,00");
    expect(kzInput(1_250_000_05)).toBe("1 250 000,05");
    expect(kzInput(99)).toBe("0,99");
    expect(parseKz(kzInput(3_456_789_12))).toBe(3_456_789_12);
  });

  it("asks for a transaction reference for every method but cash", () => {
    expect(needsReference("numerario")).toBe(false);
    for (const m of ["transferencia", "deposito", "multicaixa_express", "referencia_multicaixa", "tpa"]) expect(needsReference(m)).toBe(true);
  });
});

describe("the payer's name on the public receipt check", () => {
  it("keeps the first name and initials only", () => {
    expect(maskHolderName("Edvânia Manuel Sebastião")).toBe("Edvânia M. S.");
    expect(maskHolderName("  Nelson   capita ")).toBe("Nelson C.");
    expect(maskHolderName("Kiala")).toBe("Kiala");
  });
});

describe("charges taken only in full", () => {
  it("are none unless the university chooses, in a fixed order, ignoring what isn't a kind", () => {
    expect(fullPaymentKinds(undefined)).toEqual([]);
    expect(fullPaymentKinds({})).toEqual([]);
    expect(fullPaymentKinds({ fullPaymentKinds: ["multa", "propina", "doacao", "propina"] })).toEqual(["propina", "multa"]);
    expect(paidInFullOnly({ fullPaymentKinds: ["multa"] }, "multa")).toBe(true);
    expect(paidInFullOnly({ fullPaymentKinds: ["multa"] }, "propina")).toBe(false);
  });
});
