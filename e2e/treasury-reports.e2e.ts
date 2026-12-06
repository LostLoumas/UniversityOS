import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Tesouraria reports end to end: the head of the Tesouraria opens the year's
 * report from the menu, reads it by turma and next to last year (as it stood
 * a year ago), downloads those, switches to last year, and downloads the monthly CSV;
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

  // By turma: the demo student's EI2-M1, with its course and year.
  const turmas = cashier.locator("section").filter({ has: cashier.getByRole("heading", { name: "Por turma" }) });
  await expect(turmas.getByRole("row").filter({ hasText: "EI2-M1" })).toContainText("Engenharia Informática · 2.º ano");
  const turmasCsv = await cashier.request.get((await turmas.getByRole("link", { name: "CSV" }).getAttribute("href"))!);
  expect((await turmasCsv.text()).split("\r\n")[0]).toContain('"Turma";"Curso";"Ano";"Estudantes"');

  // Next to last year, as it stood on this day a year ago, and as it stands.
  const aYearAgo = (() => {
    const [y, m, d] = new Date().toLocaleDateString("sv-SE", { timeZone: "Africa/Luanda" }).split("-");
    return `${d}/${m}/${Number(y) - 1}`;
  })();
  const compare = cashier.locator("section").filter({ has: cashier.getByRole("heading", { name: "Comparação com 2025/2026" }) });
  await expect(compare.getByRole("columnheader", { name: `2025/2026 a ${aYearAgo}` })).toBeVisible();
  await expect(compare.getByRole("columnheader", { name: "2025/2026 hoje" })).toBeVisible();
  await expect(compare.getByRole("row").filter({ hasText: "Pago (%)" })).toContainText(/p\.p\.|=|—/);
  const compareCsv = await (await cashier.request.get((await compare.getByRole("link", { name: "CSV" }).getAttribute("href"))!)).text();
  // (after the byte-order mark that tells Excel it is UTF-8)
  expect(compareCsv.split("\r\n")[0]).toContain(`"Indicador";"2026/2027";"2025/2026 a ${aYearAgo}";"2025/2026 hoje"`);

  // Last year: all paid in the demo data.
  await cashier.getByLabel("Ano lectivo").selectOption({ label: "2025/2026" });
  await cashier.getByRole("button", { name: "Ver", exact: true }).click();
  await expect(cashier).toHaveURL(/\/tesouraria\/relatorios\?ano=/);
  await expect(months.getByRole("row").filter({ hasText: "Setembro 2025" })).toBeVisible();
  await expect(cashier.getByText("Nada em atraso")).toBeVisible();
  // Nothing before it to compare with.
  await expect(cashier.getByRole("heading", { name: /^Comparação com/ })).toHaveCount(0);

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
