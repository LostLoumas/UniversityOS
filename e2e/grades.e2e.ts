import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Grade entry end to end: the docente completes a partly graded pauta,
 * corrects a grade (a reason is required), submits it, and the Área
 * Académica finds it waiting for validation. Matemática Discreta is the demo
 * docente's pauta still in draft. The Secretaria is told through the
 * notifications in its header.
 */
test("a lecturer enters the missing grades, corrects one with a reason, and submits the pauta", async ({ browser }) => {
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/docente");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  await expect(docente.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();
  const submit = docente.getByRole("button", { name: "Submeter pauta" });
  await expect(submit).toBeDisabled(); // grades are missing

  // Fill every empty grade.
  const inputs = docente.locator('input[aria-label^="Avaliação de "], input[aria-label^="Exame de "]').filter({ visible: true });
  const count = await inputs.count();
  expect(count).toBeGreaterThan(0);
  let filled = 0;
  for (let i = 0; i < count; i++) {
    const input = inputs.nth(i);
    if ((await input.isEnabled()) && (await input.inputValue()) === "") {
      await input.fill("13");
      filled++;
    }
  }
  expect(filled).toBeGreaterThan(0);

  // An out-of-scale grade is caught before saving.
  const first = docente.locator('input[aria-label^="Avaliação de "]').filter({ visible: true }).first();
  const original = await first.inputValue();
  await first.fill("25");
  await expect(docente.getByText(/As notas devem estar entre/)).toBeVisible();
  await expect(docente.getByRole("button", { name: "Guardar notas" })).toBeDisabled();
  await first.fill(original);

  await docente.getByRole("button", { name: "Guardar notas" }).click();
  // The form reloads with the saved grades: nothing left to save, nothing missing.
  await expect(docente.getByText("Todas as notas lançadas.")).toBeVisible();
  await expect(docente.getByRole("button", { name: "Guardar notas" })).toBeDisabled();

  // Changing a grade already saved needs a reason, which goes to the history.
  await first.fill(original === "14" ? "15" : "14");
  await expect(docente.getByText(/Indique o motivo/)).toBeVisible();
  await expect(docente.getByRole("button", { name: "Guardar notas" })).toBeDisabled();
  await docente.getByPlaceholder(/correcção após revisão/).fill("Revisão da prova a pedido do estudante");
  await docente.getByRole("button", { name: "Guardar notas" }).click();
  await expect(docente.getByText("Todas as notas lançadas.")).toBeVisible();
  await docente.reload();
  await expect(docente.getByText("Revisão da prova a pedido do estudante").first()).toBeVisible();

  // Submit.
  await expect(submit).toBeEnabled();
  await submit.click();
  await docente.getByRole("button", { name: "Confirmar" }).click();
  await expect(docente.getByText(/Esta pauta já foi submetida/)).toBeVisible();
  await expect(submit).toHaveCount(0);

  // The Área Académica is told, from the bell in its header, and has it waiting.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico?estado=submetida");
  await expect(secretaria.locator("main").getByText("Matemática Discreta").first()).toBeVisible();
  await secretaria.getByRole("link", { name: /^Notificações \(\d+ por ler\)$/ }).click();
  await expect(secretaria).toHaveURL(/\/academico\/notificacoes$/);
  const notice = secretaria.getByRole("list", { name: "Notificações" }).getByRole("link", { name: /Pauta para validação.*Matemática Discreta/ });
  await expect(notice).toBeVisible();
  await secretaria.getByRole("button", { name: "Marcar todas como lidas" }).click();
  await expect(secretaria.getByText("Está tudo lido.")).toBeVisible();
  await expect(secretaria.getByRole("link", { name: "Notificações", exact: true })).toBeVisible();
  await notice.click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();

  // Someone with no pages in an area reads their notifications in their own.
  await docente.goto("/admin/notificacoes");
  await expect(docente).toHaveURL(/\/docente\/notificacoes$/);
});
