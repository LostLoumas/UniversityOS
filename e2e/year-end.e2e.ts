import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * The turn of the academic year: the Administração opens 2027/2028 and its
 * turmas, then the Secretaria renews a whole turma of 2026/2027 at once,
 * after seeing the suggestion count credits while the administrator tries
 * that rule.
 *
 * This file runs last (files run in name order): once 2027/2028 is current,
 * the portals show the new year, which the other files do not expect.
 */

const STUDENT = "Edvânia Manuel Sebastião";

test("the Administração opens a new year, and the Secretaria renews a turma with the suggested years", async ({ browser }) => {
  const admin = await sessionAs(browser, "Administração");
  await admin.goto("/admin/estrutura/calendario");
  const create = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Criar ano lectivo" }) });
  await create.getByLabel("Início").fill("2027-10-04");
  await create.getByLabel("Fim").fill("2028-07-28");
  await create.getByRole("button", { name: "Criar ano lectivo" }).click();

  const year = admin.locator("section").filter({ has: admin.getByRole("heading", { name: "2027/2028" }) });
  await expect(year).toBeVisible();
  await year.getByText("Acrescentar o 1.º semestre").click();
  await year.getByRole("button", { name: "Acrescentar semestre" }).click();
  await expect(year.getByRole("button", { name: "Tornar actual" })).toBeVisible();
  admin.once("dialog", (d) => d.accept());
  await year.getByRole("button", { name: "Tornar actual" }).click();
  await expect(admin.getByRole("heading", { name: /2027\/2028\s*Ano actual/ })).toBeVisible();

  // Turmas of the new year: the 3.º ano for those who move up, the 2.º for those who repeat.
  await admin.goto("/admin/estrutura/turmas");
  await expect(admin.getByRole("heading", { name: "Nova turma em 2027/2028" })).toBeVisible();
  const turma = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Criar turma" }) });
  for (const [ano, code] of [
    ["3", "EI3-M1"],
    ["2", "EI2-M1"],
  ]) {
    await turma.getByLabel("Curso").selectOption({ label: "Engenharia Informática" });
    await turma.locator("select[name=yearOfStudy]").selectOption(ano);
    await turma.getByLabel("Código").fill(code);
    await turma.getByRole("button", { name: "Criar turma" }).click();
    await expect(admin.getByRole("link", { name: code, exact: true })).toBeVisible();
  }

  // The Secretaria sees last year's turmas still to renew.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByRole("link", { name: "Renovar matrículas" }).click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Renovar matrículas" })).toBeVisible();
  await secretaria.getByRole("link", { name: /Turma EI2-M1 · 2026\/2027/ }).click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Turma EI2-M1 (2026/2027)" })).toBeVisible();

  // Counting credits (Definições → Matrículas), each count says its credits; then back to disciplinas.
  const rule = async (by: RegExp, credits: string) => {
    await admin.goto("/admin/definicoes");
    await admin.getByRole("radio", { name: by }).check();
    await admin.getByLabel("Créditos em atraso para transitar").fill(credits);
    await admin.getByRole("button", { name: "Guardar definições" }).click();
    await expect(admin.getByRole("status")).toContainText("Definições guardadas.");
  };
  await rule(/^Créditos em atraso/, "30");
  await secretaria.reload();
  await expect(secretaria.getByText("Transita com até 30 créditos em atraso (em Definições)", { exact: false })).toBeVisible();
  const row = secretaria.getByRole("row").filter({ hasText: STUDENT });
  await expect(row).toContainText(/sem nota publicada · \d+ créditos/);
  await expect(row).toContainText(/\(\d+ créditos\)/);
  await rule(/^Disciplinas em atraso/, "12");
  await secretaria.reload();
  await expect(secretaria.getByText("Transita com até 2 disciplinas em atraso (em Definições)", { exact: false })).toBeVisible();
  await expect(row).not.toContainText("créditos");

  // Edvânia still has 2.º ano pautas to publish: 3.º ano, to confirm, left unticked.
  await expect(row).toContainText("A confirmar");
  await expect(row.getByLabel(`Renovar ${STUDENT}`)).not.toBeChecked();
  await expect(row.getByLabel(`Ano de ${STUDENT}`)).toHaveValue("3");
  await expect(row.getByLabel(`Turma de ${STUDENT}`).locator("option:checked")).toHaveText("EI3-M1");

  // Choosing another year picks a turma of that year.
  await row.getByLabel(`Ano de ${STUDENT}`).selectOption("2");
  await expect(row.getByLabel(`Turma de ${STUDENT}`).locator("option:checked")).toHaveText("EI2-M1");
  await row.getByLabel(`Ano de ${STUDENT}`).selectOption("3");
  await expect(row.getByLabel(`Turma de ${STUDENT}`).locator("option:checked")).toHaveText("EI3-M1");

  // Renew only her: the others in the turma stay for later.
  await secretaria.getByLabel("Escolher todos").check();
  await secretaria.getByLabel("Escolher todos").uncheck();
  await row.getByLabel(`Renovar ${STUDENT}`).check();
  await expect(secretaria.getByLabel(/Lançar a matrícula e as propinas/)).toBeDisabled();
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Renovar 1 matrícula" }).click();
  await expect(secretaria.getByRole("status")).toContainText("1 matrícula renovada para 2027/2028");
  await expect(secretaria.getByRole("row").filter({ hasText: STUDENT })).toHaveCount(0);

  // Her record and her portal show the new year.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/notificacoes");
  await expect(student.getByText("Matrícula renovada para 2027/2028").first()).toBeVisible();
  await expect(student.getByText("3.º ano, turma EI3-M1.").first()).toBeVisible();
});
