import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Tesouraria reports end to end: the head of the Tesouraria opens the year's
 * report from the menu, switches to last year, and downloads the monthly CSV;
 * staff without the permission are kept out of the page and the file.
 */

test("the Tesouraria reads the year by month and course, and downloads it", async ({ browser }) => {
  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.goto("/tesouraria");
  await cashier.getByRole("link", { name: "Relatórios" }).click();
  await expect(cashier.getByRole("heading", { level: 1, name: "Relatórios" })).toBeVisible();

  // The current year by default: what was charged, paid and is still owed.
  await expect(cashier.getByLabel("Ano lectivo")).toHaveValue(/.+/);
  for (const label of ["Lançado", "Pago", "Em dívida", "Multas por atraso"]) {
    await expect(cashier.getByText(label, { exact: true }).first()).toBeVisible();
  }
  const months = cashier.locator("section").filter({ has: cashier.getByRole("heading", { name: "Por mês" }) });
  await expect(months.getByRole("row").filter({ hasText: "Outubro 2026" })).toBeVisible();
  await expect(months.getByRole("row").filter({ hasText: "Total" })).toBeVisible();
  await expect(cashier.getByRole("heading", { name: "Por curso" })).toBeVisible();
  await expect(cashier.getByRole("heading", { name: "Por tipo de cobrança" })).toBeVisible();

  // Last year: all paid in the demo data.
  await cashier.getByLabel("Ano lectivo").selectOption({ label: "2025/2026" });
  await cashier.getByRole("button", { name: "Ver", exact: true }).click();
  await expect(cashier).toHaveURL(/\/tesouraria\/relatorios\?ano=/);
  await expect(months.getByRole("row").filter({ hasText: "Setembro 2025" })).toBeVisible();
  await expect(cashier.getByText("Nada em atraso")).toBeVisible();

  // The CSV link carries the chosen year.
  const href = await months.getByRole("link", { name: "CSV" }).getAttribute("href");
  expect(href).toMatch(/^\/tesouraria\/relatorios\/csv\?ano=[^&]+&vista=meses$/);
  const csv = await cashier.request.get(href!);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(csv.headers()["content-disposition"]).toContain("tesouraria-meses-2025-2026.csv");
  const body = await csv.text();
  expect(body.split("\r\n")[0]).toContain('"Mês";"Lançado (Kz)";"Pago (Kz)"');
  expect(body).toContain('"Setembro 2025";');

  // Without the reports permission: no page, no file.
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/tesouraria/relatorios");
  await expect(docente).toHaveURL(/\/docente$/);
  expect((await docente.request.get(href!)).status()).toBe(403);
});
