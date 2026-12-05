import { expect, test } from "@playwright/test";
import { anonymous, sessionAs } from "./helpers";

/** The front page: the right door for each visitor, and none for those already signed in. */

test("a visitor finds sign-in, first access and the document check on the front page", async ({ browser }) => {
  const page = await anonymous(browser);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/A sua vida académica, sem filas\./);

  // Each kind of person has their tab; arrow keys move between them.
  await page.getByRole("tab", { name: "Estudante" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Docente" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toContainText("A chamada aula a aula");

  // The check works from here, without an account.
  await page.getByPlaceholder("XXXX-XXXX-XXXX-XXXX").fill("ABCD");
  await page.getByRole("button", { name: "Verificar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "16 letras e números" })).toBeVisible();

  await page.getByRole("link", { name: /Primeiro acesso/ }).first().click();
  await expect(page).toHaveURL(/\/ativar$/);
  await page.goto("/");
  await page.getByRole("link", { name: /Entrar no portal/ }).first().click();
  await expect(page).toHaveURL(/\/entrar$/);
});

test("someone signed in goes straight to their area", async ({ browser }) => {
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/");
  await expect(student).toHaveURL(/\/estudante/);
});
