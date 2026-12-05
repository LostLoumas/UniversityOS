import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * A document with an emolumento: the demo university charges 1 500 Kz for a
 * declaração de matrícula. The demo student first settles her overdue
 * propinas at the Tesouraria (nobody asks for documents while in arrears);
 * she asks and is given the reference; the Secretaria can't issue it yet; the
 * Tesouraria records the payment; then the Secretaria issues it and the
 * student sees it paid and ready.
 */

const KIND = "Declaração de matrícula";

test("a document with an emolumento is issued once the Tesouraria records its payment", async ({ browser }) => {
  // The Tesouraria settles what the student owes past its date.
  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.getByLabel("Procurar estudante").fill("20250147");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  const account = cashier.url();
  const overdue = cashier.getByRole("radio", { name: /em atraso/ });
  for (let left = await overdue.count(); left > 0; left = await overdue.count()) {
    await overdue.first().check();
    await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
    await cashier.getByRole("button", { name: "Registar pagamento e emitir recibo" }).click();
    await expect(cashier.getByText(/registado no recibo RC-\d{4}\/\d{5}/)).toBeVisible();
    await cashier.goto(account);
    await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  }

  // The student sees the price, asks, and is told how to pay.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/documentos");
  const option = student.locator("label").filter({ has: student.getByRole("radio") }).filter({ hasText: KIND });
  await expect(option).toContainText("Emolumento: 1 500,00 Kz");
  await option.getByRole("radio").check();
  await student.getByLabel("Para que efeito (opcional)").fill("inscrição no estágio profissional");
  await student.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(student.getByRole("status")).toContainText("Pague o emolumento na Tesouraria");
  const request = student.getByRole("listitem").filter({ hasText: "inscrição no estágio profissional" }).filter({ hasText: "Pedido recebido" });
  await expect(request).toContainText("Emolumento por pagar: 1 500,00 Kz");
  const reference = (await request.locator(".font-mono").innerText()).trim();
  expect(reference).toMatch(/^D20250147[0-9A-F]{6}$/);

  // The Secretaria sees it unpaid and can't issue it yet.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/documentos");
  const row = secretaria.getByRole("row").filter({ hasText: KIND }).filter({ hasText: "inscrição no estágio profissional" });
  await expect(row).toContainText("Por pagar");
  await row.getByRole("link").first().click();
  await expect(secretaria.getByRole("heading", { level: 1, name: new RegExp(KIND) })).toBeVisible();
  await expect(secretaria.getByText("Aguarda o pagamento do emolumento")).toBeVisible();
  await expect(secretaria.getByRole("button", { name: "Emitir documento" })).toHaveCount(0);
  const requestPage = secretaria.url();

  // The Tesouraria records the payment against that charge.
  await cashier.goto(account);
  await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  await cashier.getByRole("radio", { name: new RegExp(`Emolumento — ${KIND}.*${reference}`) }).check();
  await expect(cashier.getByLabel("Valor recebido (Kz)")).toHaveValue("1 500,00");
  await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
  await cashier.getByRole("button", { name: "Registar pagamento e emitir recibo" }).click();
  await expect(cashier.getByText(/registado no recibo RC-\d{4}\/\d{5}/)).toBeVisible();

  // Now the Secretaria issues it.
  await secretaria.goto(requestPage);
  await expect(secretaria.getByText("Emolumento pago").first()).toBeVisible();
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Emitir documento" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Documento emitido" })).toBeVisible();

  // The student sees it paid and ready.
  await student.reload();
  const ready = student.getByRole("listitem").filter({ hasText: "inscrição no estágio profissional" }).filter({ hasText: "Pronto a levantar" });
  await expect(ready).toContainText("Emolumento de 1 500,00 Kz pago.");
  await expect(ready.getByRole("link", { name: "Ver e imprimir" })).toBeVisible();
});
