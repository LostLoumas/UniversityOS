/**
 * The university's bank accounts, where students pay by transfer, deposit or
 * Multicaixa Express. Angolan IBANs: "AO", two check digits and 21 digits
 * (bank, branch, account and the national check digits), 25 characters in
 * all, checked with the ISO 13616 rule (mod 97). Pure, no database.
 */

export type BankAccount = { bank: string; iban: string; holder: string };

/** How many accounts the settings keep: students shouldn't have to choose among more. */
export const MAX_BANK_ACCOUNTS = 3;

/** "AO06 0040 0000 1234 5678 1017 3" or with no spaces → "AO06004000001234567810173". */
export const normalizeIban = (input: string) => input.replace(/[\s.-]/g, "").toUpperCase();

/** Whether an IBAN's check digits hold (mod 97 = 1), digits and letters as ISO 13616 counts them. */
export function ibanChecks(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const value = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of value) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** An Angolan IBAN as typed, checked: the clean form, or why not. */
export function parseAngolanIban(input: string): { iban: string } | { error: string } {
  const iban = normalizeIban(input);
  if (!iban.startsWith("AO")) return { error: "Um IBAN angolano começa por AO." };
  if (!/^AO\d{23}$/.test(iban)) return { error: "O IBAN angolano tem AO e 23 algarismos." };
  if (!ibanChecks(iban)) return { error: "Este IBAN não está certo: confira os algarismos." };
  return { iban };
}

/** In groups of four, as printed by the banks: "AO06 0040 0000 1234 5678 1017 3". */
export const formatIban = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();

export type BankAccountInput = { bank: string; iban: string; holder: string };

/**
 * The accounts typed in the settings form, in order. A row left empty is
 * dropped; a row with anything in it needs the bank, the IBAN and the holder.
 * Field errors are keyed `bank_0`, `iban_0`, `holder_0`…
 */
export function parseBankAccounts(rows: readonly BankAccountInput[]): { accounts: BankAccount[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const accounts: BankAccount[] = [];
  const clean = (v: string) => v.replace(/\s+/g, " ").trim();
  rows.slice(0, MAX_BANK_ACCOUNTS).forEach((row, i) => {
    const bank = clean(row.bank);
    const holder = clean(row.holder);
    if (!bank && !row.iban.trim() && !holder) return;
    if (bank.length < 2) errors[`bank_${i}`] = "Indique o banco.";
    else if (bank.length > 60) errors[`bank_${i}`] = "No máximo 60 caracteres.";
    if (holder.length < 3) errors[`holder_${i}`] = "Indique o titular da conta, como está no banco.";
    else if (holder.length > 100) errors[`holder_${i}`] = "No máximo 100 caracteres.";
    const parsed = parseAngolanIban(row.iban);
    if ("error" in parsed) errors[`iban_${i}`] = row.iban.trim() ? parsed.error : "Indique o IBAN.";
    else if (accounts.some((a) => a.iban === parsed.iban)) errors[`iban_${i}`] = "Esta conta já está acima.";
    if (!errors[`bank_${i}`] && !errors[`holder_${i}`] && !errors[`iban_${i}`] && "iban" in parsed) accounts.push({ bank, iban: parsed.iban, holder });
  });
  return { accounts, errors };
}

/** The accounts kept in the settings, or none. */
export const bankAccounts = (settings: { bankAccounts?: BankAccount[] } | null | undefined) => settings?.bankAccounts ?? [];

/** Two lists of accounts are the same (jsonb may reorder each object's keys). */
export const sameAccounts = (a: readonly BankAccount[], b: readonly BankAccount[]) =>
  JSON.stringify(a.map((x) => [x.bank, x.iban, x.holder])) === JSON.stringify(b.map((x) => [x.bank, x.iban, x.holder]));
