import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Lessons left before exclusion: the demo student sees, per disciplina, how
 * many more lessons she may miss by the end of the semester and how that is
 * counted; the docente sees it per student. The numbers move with today's
 * date, so only their form is checked.
 */

test("the student and the docente see how many more lessons can be missed", async ({ browser }) => {
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/presencas");
  const row = student.getByRole("listitem").filter({ hasText: "Matemática Discreta" });
  await expect(row).toContainText(/(Pode faltar a mais \d+ aulas?\.|Não pode faltar a mais nenhuma aula\.|Recupera o mínimo se não faltar a mais|já não chega ao mínimo)/);
  await expect(row).toContainText(/Até \d{2}\/\d{2}\/\d{4}, \d+ aulas previstas\./);

  await row.getByRole("link").click();
  await expect(student.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();
  const outlook = student.getByText(/aulas? previstas?: \d+ já dadas e \d+ pelo horário/);
  await expect(outlook).toBeVisible();
  await expect(outlook).toContainText("Para chegar aos 75%");
  await expect(outlook).toContainText("Cada 3 atrasos contam como uma falta.");

  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/docente/presencas");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  await expect(docente.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();
  await expect(docente.getByRole("columnheader", { name: "Pode faltar a mais" })).toBeVisible();
  await expect(docente.getByText(/pelo horário até \d{2}\/\d{2}\/\d{4}: "Pode faltar a mais" conta com elas/)).toBeVisible();
  const edvania = docente.getByRole("row").filter({ hasText: "Edvânia Manuel Sebastião" });
  await expect(edvania.getByRole("cell").last()).toHaveText(/^(\d+ aulas?|Nenhuma aula|Já não chega ao mínimo)(para recuperar o mínimo)?$/);
});
