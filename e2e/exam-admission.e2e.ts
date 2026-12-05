import { expect, test, type Locator } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Admission to the exam despite absences: the Secretaria admits a student at
 * risk in Matemática Discreta (the demo docente's pauta, still being
 * entered), with a reason; it shows on the overview and on the docente's
 * pauta; then the Secretaria revokes it, with a reason, and it moves to the
 * history. Revoked at the end, so the grades test finds the pauta as seeded.
 */

const STUDENT = "Délcia Afonso Pedro";

/** Pick the option whose text contains every `text` (labels carry rates that change). */
async function choose(select: Locator, ...text: string[]) {
  let option = select.locator("option");
  for (const t of text) option = option.filter({ hasText: t });
  await select.selectOption((await option.first().getAttribute("value"))!);
}

test("the Secretaria admits a student to the exam despite absences, then revokes it", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/presencas");
  await secretaria.getByRole("link", { name: "Admissões a exame" }).click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Admissões a exame" })).toBeVisible();

  // A short reason is refused by the form; a real one goes through.
  const grant = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Admitir ao exame" }) });
  await choose(grant.getByLabel("Estudante e disciplina"), STUDENT, "Matemática Discreta");
  await grant.getByLabel(/Motivo/).fill("Internamento de 02/11 a 20/11/2026, atestado médico entregue.");
  secretaria.once("dialog", (d) => d.accept());
  await grant.getByRole("button", { name: "Admitir ao exame" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Estudante admitido ao exame");

  const active = secretaria.getByRole("list", { name: "Admitidos ao exame" });
  const item = active.getByRole("listitem").filter({ hasText: STUDENT });
  await expect(item).toContainText("Matemática Discreta · Turma EI2-M1 · pauta em lançamento");
  await expect(item).toContainText("“Internamento de 02/11 a 20/11/2026, atestado médico entregue.”");
  await expect(item).toContainText(/Admitido por .+ a \d{2}\/\d{2}\/\d{4}/);
  await expect(grant.getByRole("option", { name: new RegExp(`${STUDENT}.*Matemática Discreta`) })).toHaveCount(0);

  // The overview marks it.
  await secretaria.goto(`/academico/presencas?q=${encodeURIComponent("20250199")}`);
  await expect(secretaria.getByRole("row").filter({ hasText: "Matemática Discreta" })).toContainText("Admitido ao exame");

  // The docente sees it on the pauta, without the reason.
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/docente");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  await expect(docente.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();
  const row = docente.getByRole("row").filter({ hasText: STUDENT }).filter({ visible: true });
  await expect(row).toContainText("Admitido ao exame pela Secretaria, apesar das faltas");
  await expect(docente.locator("main")).not.toContainText("atestado");

  // Revoked, with a reason: it moves to the history.
  await secretaria.goto("/academico/presencas/admissoes");
  await item.getByText("Revogar admissão").click();
  await item.getByLabel(/Motivo/).fill("Atestado não confirmado pelo hospital");
  secretaria.once("dialog", (d) => d.accept());
  await item.getByRole("button", { name: "Revogar" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Admissão revogada");
  await expect(active).toHaveCount(0);
  const history = secretaria.getByRole("list", { name: "Admissões revogadas" });
  await expect(history).toContainText(STUDENT);
  await expect(history).toContainText("“Atestado não confirmado pelo hospital”");

  await docente.reload();
  await expect(docente.getByRole("row").filter({ hasText: STUDENT }).filter({ visible: true })).not.toContainText("Admitido ao exame");
});
