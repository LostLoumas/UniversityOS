import { describe, expect, it } from "vitest";
import { bankAccounts, formatIban, ibanChecks, normalizeIban, parseAngolanIban, parseBankAccounts, sameAccounts } from "./bank";

const IBAN = "AO06999900010001234567861";
const OTHER = "AO06999900020007654321077";

describe("Angolan IBANs", () => {
  it("accepts a valid IBAN typed with spaces, dots or lower case", () => {
    expect(parseAngolanIban(IBAN)).toEqual({ iban: IBAN });
    expect(parseAngolanIban("ao06 9999 0001 0001 2345 6786 1")).toEqual({ iban: IBAN });
    expect(parseAngolanIban("AO06.9999.0001.0001.2345.6786.1")).toEqual({ iban: IBAN });
    expect(normalizeIban(" ao06-9999 ")).toBe("AO069999");
  });

  it("says what is wrong with one that isn't", () => {
    expect(parseAngolanIban("PT50000201231234567890154")).toEqual({ error: "Um IBAN angolano começa por AO." });
    expect(parseAngolanIban("AO0699990001000123456786")).toEqual({ error: "O IBAN angolano tem AO e 23 algarismos." });
    expect(parseAngolanIban("AO06999900010001234567A61")).toEqual({ error: "O IBAN angolano tem AO e 23 algarismos." });
    // One digit changed, or two swapped: the check digits catch both.
    expect(parseAngolanIban("AO06999900010001234567862")).toEqual({ error: "Este IBAN não está certo: confira os algarismos." });
    expect(parseAngolanIban("AO06999900010001234567681")).toEqual({ error: "Este IBAN não está certo: confira os algarismos." });
  });

  it("checks IBANs of other countries by the same rule", () => {
    expect(ibanChecks("GB82WEST12345698765432")).toBe(true);
    expect(ibanChecks("GB82WEST12345698765433")).toBe(false);
  });

  it("prints in groups of four", () => {
    expect(formatIban(IBAN)).toBe("AO06 9999 0001 0001 2345 6786 1");
  });
});

describe("the accounts in the settings form", () => {
  const empty = { bank: "", iban: "", holder: "" };

  it("keeps the filled rows, cleaned, and drops the empty ones", () => {
    const { accounts, errors } = parseBankAccounts([
      empty,
      { bank: "  Banco   Exemplo ", iban: "ao06 9999 0001 0001 2345 6786 1", holder: "Universidade Palanca" },
      empty,
    ]);
    expect(errors).toEqual({});
    expect(accounts).toEqual([{ bank: "Banco Exemplo", iban: IBAN, holder: "Universidade Palanca" }]);
    expect(parseBankAccounts([empty, empty])).toEqual({ accounts: [], errors: {} });
  });

  it("asks for what is missing in a row that was started, keyed by row", () => {
    const { accounts, errors } = parseBankAccounts([
      { bank: "Banco Exemplo", iban: IBAN, holder: "Universidade Palanca" },
      { bank: "", iban: "", holder: "Universidade Palanca" },
      { bank: "Banco Exemplo", iban: "AO06 1234", holder: "" },
    ]);
    expect(accounts).toHaveLength(1);
    expect(errors).toEqual({
      bank_1: "Indique o banco.",
      iban_1: "Indique o IBAN.",
      holder_2: "Indique o titular da conta, como está no banco.",
      iban_2: "O IBAN angolano tem AO e 23 algarismos.",
    });
  });

  it("refuses the same account twice, and keeps no more than three", () => {
    const row = { bank: "Banco Exemplo", iban: IBAN, holder: "Universidade Palanca" };
    expect(parseBankAccounts([row, { ...row, iban: formatIban(IBAN) }]).errors).toEqual({ iban_1: "Esta conta já está acima." });
    const four = parseBankAccounts([row, { ...row, iban: OTHER }, empty, { ...row, iban: "AO06" }]);
    expect(four).toEqual({ accounts: [row, { ...row, iban: OTHER }], errors: {} });
  });

  it("compares lists by content and order, whatever the key order", () => {
    const a = [{ bank: "B", iban: IBAN, holder: "H" }];
    expect(sameAccounts(a, [{ holder: "H", iban: IBAN, bank: "B" }])).toBe(true);
    expect(sameAccounts(a, [])).toBe(false);
    expect(sameAccounts([...a, { bank: "B", iban: OTHER, holder: "H" }], [{ bank: "B", iban: OTHER, holder: "H" }, ...a])).toBe(false);
    expect(bankAccounts(undefined)).toEqual([]);
    expect(bankAccounts({})).toEqual([]);
  });
});
