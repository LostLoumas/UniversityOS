import { expect, test, type Locator } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * A disciplina still owed, taken with another turma, and the test clash it
 * brings: Celso Nzinga Mbala (EI2-M1) failed Matemática last year; the
 * Secretaria puts him in the night first-year turma's Matemática, sets a test
 * of his own turma, then the night turma's an hour later. It is allowed, and
 * flagged on the test, the turmas and his page; taking him out clears it.
 * Uses EI1-N1 and dates in 2030, clear of the other browser tests.
 */

/** Pick the option whose text contains `text` (labels carry counts that change). */
async function choose(select: Locator, text: string) {
  const value = await select.locator("option", { hasText: text }).first().getAttribute("value");
  await select.selectOption(value!);
}

test("a disciplina taken with another turma: its test clashes are flagged, not refused", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByLabel("Procurar estudante").fill("20250186");
  await secretaria.getByLabel("Procurar estudante").press("Enter");
  await secretaria.getByRole("link", { name: /Celso Nzinga Mbala/ }).first().click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Celso Nzinga Mbala" })).toBeVisible();
  const studentPage = secretaria.url();

  const owed = secretaria.locator("section").filter({ has: secretaria.getByRole("heading", { name: "Disciplinas de outras turmas" }) });
  await owed.getByText("Inscrever numa disciplina em atraso").click();
  await choose(owed.getByLabel("Disciplina"), "turma EI1-N1");
  await owed.getByRole("button", { name: "Inscrever" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Inscrito na disciplina" })).toBeVisible();
  await expect(owed.getByRole("list", { name: "Disciplinas de outras turmas" })).toContainText("Matemática");
  await expect(owed.getByRole("list", { name: "Disciplinas de outras turmas" })).toContainText("Turma EI1-N1");

  // A test of his own turma.
  await secretaria.goto("/academico/horarios");
  await secretaria.getByRole("row").filter({ hasText: "EI2-M1" }).getByRole("link", { name: "EI2-M1" }).click();
  let mark = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Marcar e avisar" }) });
  await choose(mark.getByLabel("Disciplina"), "Bases de Dados I");
  await mark.getByLabel("Data").fill("2030-02-05");
  await mark.getByLabel("Hora").fill("09:00");
  await choose(mark.getByLabel(/Sala/), "Sala B-14");
  await mark.getByRole("button", { name: "Marcar e avisar" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Prova marcada" })).toBeVisible();
  await expect(secretaria.getByRole("alert").filter({ hasText: "outra prova" })).toHaveCount(0);

  // The night turma's Matemática an hour later: saved, with a warning.
  await secretaria.getByRole("link", { name: "Todas as turmas" }).click();
  await secretaria.getByRole("row").filter({ hasText: "EI1-N1" }).getByRole("link", { name: "EI1-N1" }).click();
  mark = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Marcar e avisar" }) });
  await choose(mark.getByLabel("Disciplina"), "Matemática (EI101)");
  await mark.getByLabel("Data").fill("2030-02-05");
  await mark.getByLabel("Hora").fill("10:00");
  await choose(mark.getByLabel(/Sala/), "Sala D-2");
  await mark.getByRole("button", { name: "Marcar e avisar" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Prova marcada" })).toBeVisible();
  await expect(secretaria.getByRole("alert").filter({ hasText: "1 estudante tem outra prova a essa hora" })).toBeVisible();

  const test = secretaria.getByRole("listitem").filter({ hasText: "05/02/2030" }).filter({ hasText: "Matemática" });
  await expect(test.getByText("1 estudante com outra prova")).toBeVisible();
  await test.getByText("1 estudante com outra prova").click();
  const who = test.getByRole("list", { name: "Estudantes com outra prova" });
  await expect(who).toContainText("Celso Nzinga Mbala");
  await expect(who).toContainText("Bases de Dados I (turma EI2-M1), 09:00–11:00");

  // Both turmas show it in the summary.
  await secretaria.getByRole("link", { name: "Todas as turmas" }).click();
  for (const code of ["EI1-N1", "EI2-M1"]) {
    await expect(secretaria.getByRole("row").filter({ hasText: code })).toContainText("1 prova coincide com outra de estudantes");
  }

  // His page lists it; taking him out of the disciplina clears it.
  await secretaria.goto(studentPage);
  await expect(owed.getByRole("alert")).toContainText("Provas a 05/02/2030: ");
  await expect(owed.getByRole("alert")).toContainText("Bases de Dados I (EI2-M1, 09:00)");
  secretaria.once("dialog", (d) => d.accept());
  await owed.getByRole("button", { name: "Retirar" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Inscrição retirada" })).toBeVisible();
  await expect(owed.getByRole("alert")).toHaveCount(0);
  await secretaria.goto("/academico/horarios");
  await expect(secretaria.getByRole("row").filter({ hasText: "EI1-N1" })).not.toContainText("coincide");
});
