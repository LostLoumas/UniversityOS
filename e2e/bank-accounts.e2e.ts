import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * The university's bank accounts: the administrator adds one in Definições
 * (a mistyped IBAN is refused), the student sees it in Propinas next to the
 * references to quote, and the Tesouraria sees it when recording a transfer.
 */

const IBAN = "AO06 9999 0003 0005 5500 0771 8";

test("an account the administrator adds reaches the student and the Tesouraria", async ({ browser }) => {
  const admin = await sessionAs(browser, "Administração");
  await admin.goto("/admin/definicoes");
  const third = admin.getByRole("group", { name: "Conta 3" });
  await third.getByRole("textbox", { name: /^Banco/ }).fill("Banco Exemplo");
  await third.getByRole("textbox", { name: /^Titular/ }).fill("Universidade Palanca · Emolumentos");
  // One digit wrong: the check digits catch it.
  await third.getByRole("textbox", { name: /^IBAN/ }).fill("AO06 9999 0003 0005 5500 0771 9");
  await admin.getByRole("button", { name: "Guardar definições" }).click();
  await expect(admin.getByRole("alert").filter({ hasText: "Corrija" })).toContainText("Conta 3: IBAN: Este IBAN não está certo: confira os algarismos.");
  await third.getByRole("textbox", { name: /^IBAN/ }).fill(IBAN.replaceAll(" ", "").toLowerCase());
  await admin.getByRole("button", { name: "Guardar definições" }).click();
  await expect(admin.getByRole("status")).toContainText("Definições guardadas.");
  await admin.reload();
  await expect(admin.getByRole("group", { name: "Conta 3" }).getByRole("textbox", { name: /^IBAN/ })).toHaveValue(IBAN);

  // The student sees the three accounts under "Como pagar", with the reference to quote.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/propinas#como-pagar");
  const accounts = student.getByRole("list", { name: "Contas da universidade" }).getByRole("listitem");
  await expect(accounts).toHaveCount(3);
  await expect(accounts.filter({ hasText: IBAN })).toContainText("Banco Exemplo · Universidade Palanca · Emolumentos");
  await expect(accounts.filter({ hasText: IBAN }).getByRole("button", { name: "Copiar IBAN" })).toBeVisible();
  await expect(student.locator("#como-pagar")).toContainText("escreva-a no descritivo da transferência");

  // The Tesouraria sees them when a payment came in by transfer, not in cash.
  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.getByLabel("Procurar estudante").fill("20250147");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  const shown = cashier.getByRole("list", { name: "Contas da universidade" });
  await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
  await expect(shown).toHaveCount(0);
  await cashier.getByLabel("Meio de pagamento").selectOption("transferencia");
  await expect(shown).toContainText(IBAN);
  await expect(shown.getByRole("listitem")).toHaveCount(3);
});
