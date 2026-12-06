import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Charges taken only in full: the administrator ticks Propinas in
 * Definições; the Tesouraria's form then fixes the amount at what is owed on
 * a propina (and still takes part of an emolumento), the student reads it
 * under "Como pagar", and the rule is taken off again for the files after.
 */

async function wholePropinas(admin: import("@playwright/test").Page, on: boolean) {
  await admin.goto("/admin/definicoes");
  const box = admin.getByRole("group", { name: "Só se pagam por inteiro" }).getByRole("checkbox", { name: "Propinas" });
  await (on ? box.check() : box.uncheck());
  await admin.getByRole("button", { name: "Guardar definições" }).click();
  await expect(admin.getByRole("status")).toContainText("Definições guardadas.");
}

test("a propina taken only in full: the Tesouraria records what is owed, and the student is told", async ({ browser }) => {
  const admin = await sessionAs(browser, "Administração");
  await wholePropinas(admin, true);

  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.getByLabel("Procurar estudante").fill("20250147");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  await cashier.getByRole("radio", { name: /^Propina/ }).first().check();
  const amount = cashier.getByLabel("Valor recebido (Kz)");
  await expect(amount).toHaveAttribute("readonly", "");
  await expect(cashier.getByText(/^Só se paga por inteiro: [\d\s ]+,\d{2}\sKz\.$/)).toBeVisible();

  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/propinas#como-pagar");
  await expect(student.locator("#como-pagar")).toContainText("Pague por inteiro");
  await expect(student.locator("#como-pagar")).toContainText("A Tesouraria só aceita o valor em falta, de uma vez, para as propinas.");

  await wholePropinas(admin, false);
  await cashier.reload();
  await cashier.getByRole("radio", { name: /^Propina/ }).first().check();
  await expect(cashier.getByLabel("Valor recebido (Kz)")).not.toHaveAttribute("readonly");
  await expect(cashier.getByText(/Um valor menor fica como pagamento parcial/)).toBeVisible();
  await student.reload();
  await expect(student.locator("#como-pagar")).not.toContainText("Pague por inteiro");
});
