import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * The lesson calendar: the Secretaria sees the seeded holidays and marks a
 * day without lessons; the docente cancels one of their lessons, the student
 * sees it on their timetable with the reason, and the docente puts it back.
 * Then the Secretaria marks the national holidays the portal works out.
 */

const REASON = "o docente acompanha a visita de estudo à Refinaria";

test("days without lessons and a cancelled lesson reach the docente and the student", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/horarios/calendario");
  await expect(secretaria.getByRole("heading", { level: 1, name: "Horários e provas" })).toBeVisible();
  await expect(secretaria.getByRole("row").filter({ hasText: "Férias de Natal e Ano Novo" })).toContainText("21/12/2026 a 01/01/2027");
  const mark = secretaria.locator("form").filter({ has: secretaria.getByLabel("Primeiro dia") });
  await mark.getByLabel("Primeiro dia").fill("2027-01-08");
  await mark.getByLabel("Motivo").fill("Jornadas científicas da universidade");
  await mark.getByLabel("Tipo").selectOption("outro");
  await mark.getByRole("button", { name: "Marcar" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Registado");
  await expect(secretaria.getByRole("row").filter({ hasText: "Jornadas científicas da universidade" })).toContainText("08/01/2027");

  // The docente cancels Friday's Matemática Discreta on 15/01.
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/docente/horario");
  const cancel = docente.locator("form").filter({ has: docente.getByRole("button", { name: "Cancelar a aula e avisar" }) });
  await cancel.getByRole("combobox", { name: /^Aula/ }).selectOption({ label: "EI2-M1 · Matemática Discreta · sexta, 08:00–09:30" });
  await cancel.getByRole("textbox", { name: /^Data/ }).fill("2027-01-15");
  await cancel.getByRole("textbox", { name: /^Motivo/ }).fill(REASON);
  await cancel.getByRole("button", { name: "Cancelar a aula e avisar" }).click();
  await expect(docente.getByRole("status")).toContainText("Aula cancelada");
  const cancelled = docente.getByRole("listitem").filter({ hasText: REASON });
  await expect(cancelled).toContainText("Sexta, 15/01/2027");
  await expect(docente.getByText("Jornadas científicas da universidade")).toBeVisible();

  // The student sees it, with the reason, and is told.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/horario");
  const notice = student.getByRole("list", { name: "Aulas canceladas" }).getByRole("listitem").filter({ hasText: REASON });
  await expect(notice).toContainText("Matemática Discreta");
  await expect(notice).toContainText("Sexta, 15/01/2027 · 08:00–09:30");
  await student.goto("/estudante/notificacoes");
  await expect(student.getByText(`Motivo: ${REASON}`).first()).toBeVisible();

  // The docente puts it back.
  docente.once("dialog", (d) => d.accept());
  await cancelled.getByRole("button", { name: "Afinal há aula" }).click();
  await expect(docente.getByRole("status")).toContainText("volta a realizar-se");
  await expect(docente.getByRole("listitem").filter({ hasText: REASON })).toHaveCount(0);
});

test("the Secretaria marks the year's national holidays and pontes at once", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/horarios/calendario");
  const card = secretaria.locator("section").filter({ has: secretaria.getByRole("heading", { name: "Feriados nacionais" }) });
  await expect(card).toContainText("2026/2027: 5 por marcar");
  // Those not yet marked come ticked; past ones with lessons and those already marked can't be.
  await expect(card.getByLabel(/^05\/02\/2027/)).toBeChecked();
  await expect(card.getByLabel(/^05\/02\/2027/)).toHaveAccessibleName(/Dia do Início da Luta Armada de Libertação Nacional \(ponte\)/);
  await expect(card.getByLabel(/^02\/11\/2026/)).toBeDisabled();
  await expect(card.getByText(/^Houve aula registada de /).first()).toBeVisible();
  await expect(card.getByLabel(/^25\/12\/2026/)).toBeDisabled();

  // Leave the 1st of May for later.
  await card.getByLabel(/^01\/05\/2027/).uncheck();
  await card.getByRole("button", { name: "Marcar os escolhidos" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Marcados 4 feriados sem aulas");
  await expect(secretaria.getByRole("row").filter({ hasText: "Carnaval (ponte)" })).toContainText("08/02/2027");
  await expect(card.getByLabel(/^08\/02\/2027/)).toBeDisabled();
  await expect(card.getByLabel(/^01\/05\/2027/)).toBeEnabled();
  await expect(card).toContainText("2026/2027: 1 por marcar");
});
