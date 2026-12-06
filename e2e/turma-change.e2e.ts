import { expect, test, type Page } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * A turma change in the middle of the semester: a first-year student of
 * EI1-M1 already has a lesson and a mark in Álgebra Linear; the Secretaria
 * moves them to the night turma EI1-N1 with a reason, and both come along.
 * The docente sees the lesson counted in the new turma's register, and the
 * move in the new pauta's history.
 */

const NAME = "Rosa Mudança Kiame";
const DISCIPLINE = "Álgebra Linear";
const REASON = "Começou a trabalhar de manhã";

/** The docente's page of Álgebra Linear for one turma, from a list of their disciplinas. */
async function openDiscipline(docente: Page, from: string, turma: string) {
  await docente.goto(from);
  await docente.locator(`a:has-text("${DISCIPLINE}")`).filter({ hasText: turma }).first().click();
  await expect(docente.getByRole("heading", { level: 1, name: DISCIPLINE })).toBeVisible();
  await expect(docente.getByText(new RegExp(`Turma ${turma}`)).first()).toBeVisible();
}

test("a student changes turma mid-semester, and their lesson and mark go along", async ({ browser }) => {
  // Registered in the day turma.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes/novo");
  await secretaria.getByLabel("Nome completo").fill(NAME);
  await secretaria.getByLabel("N.º do BI").fill("004455667LA031");
  await secretaria.getByLabel("Data de nascimento").fill("02/07/2006");
  await secretaria.getByLabel("Género").selectOption("F");
  await secretaria.getByLabel("Telefone").fill("923 555 044");
  await secretaria.getByLabel("Município").fill("Cazenga");
  const turma = secretaria.getByRole("combobox", { name: /^Turma/ });
  const day = await turma.locator("option", { hasText: "EI1-M1" }).getAttribute("value");
  await turma.selectOption(day!);
  await secretaria.getByRole("button", { name: "Registar estudante" }).click();
  await expect(secretaria.getByText(NAME, { exact: true }).first()).toBeVisible();

  // The docente takes the roll for Álgebra Linear with EI1-M1 and enters the student's continuous assessment.
  const docente = await sessionAs(browser, "Docente");
  await openDiscipline(docente, "/docente/presencas", "EI1-M1");
  const form = docente.locator("details").filter({ hasText: "Registar uma aula" }).filter({ visible: true });
  if (!(await form.evaluate((d) => (d as HTMLDetailsElement).open))) await form.locator("summary").click();
  await form.getByLabel("Data").fill("2026-11-24");
  await form.getByLabel("Início").fill("10:00");
  await form.getByLabel("Sumário").fill("Matrizes e determinantes");
  await form.getByRole("button", { name: "Abrir folha de presenças" }).click();
  await expect(docente).toHaveURL(/\/docente\/presencas\/aulas\/[0-9a-f-]{36}$/);
  await docente.getByRole("button", { name: "Marcar os restantes como presentes" }).click();
  await docente.getByRole("button", { name: "Submeter presenças" }).click();
  await docente.getByRole("button", { name: "Confirmar" }).click();
  await expect(docente.getByText("Presenças submetidas. Os estudantes já as vêem no portal.")).toBeVisible();

  await openDiscipline(docente, "/docente", "EI1-M1");
  await docente.getByLabel(`Avaliação de ${NAME}`).fill("14");
  await docente.getByRole("button", { name: "Guardar notas" }).click();
  await expect(docente.getByLabel(`Avaliação de ${NAME}`)).toHaveValue("14");

  // The Secretaria sees what would go with the student, needs a reason, and moves them.
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByLabel("Procurar estudante").fill(NAME);
  await secretaria.getByLabel("Procurar estudante").press("Enter");
  await secretaria.getByRole("link", { name: NAME }).click();
  await secretaria.getByText("Mudar de turma ou de regime").click();
  const change = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Mudar", exact: true }) });
  await expect(change.getByText("Passam para a nova turma, na mesma disciplina:")).toBeVisible();
  await expect(change.getByRole("listitem").filter({ hasText: DISCIPLINE })).toContainText("1 aula registada, notas lançadas");
  const target = change.getByRole("combobox", { name: /^Turma/ });
  await target.selectOption((await target.locator("option", { hasText: "EI1-N1" }).getAttribute("value"))!);
  await expect(change.getByRole("textbox", { name: /^Motivo/ })).toHaveAttribute("required", "");
  await change.getByRole("textbox", { name: /^Motivo/ }).fill(REASON);
  secretaria.once("dialog", (d) => d.accept());
  await change.getByRole("button", { name: "Mudar", exact: true }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Turma ou regime alterados" })).toBeVisible();
  await expect(secretaria.getByText("EI1-N1").first()).toBeVisible();

  // With EI1-N1, the lesson counts and is marked as the other turma's; the pauta has the mark and the move.
  await openDiscipline(docente, "/docente/presencas", "EI1-N1");
  const row = docente.getByRole("row").filter({ hasText: NAME });
  await expect(row).toContainText("Inclui 1 aula na turma EI1-M1");
  await expect(row).toContainText("100");

  await openDiscipline(docente, "/docente", "EI1-N1");
  await expect(docente.getByLabel(`Avaliação de ${NAME}`)).toHaveValue("14");
  await expect(docente.getByText(/mudou de turma/).first()).toBeVisible();
  await expect(docente.getByText(`Motivo: “${REASON}”`).first()).toBeVisible();

  // The docente was told about both turmas.
  await docente.goto("/docente/notificacoes");
  await expect(docente.getByText(`${NAME} entrou na turma EI1-N1`)).toBeVisible();
  await expect(docente.getByText(`${NAME} saiu da turma EI1-M1`)).toBeVisible();
});
