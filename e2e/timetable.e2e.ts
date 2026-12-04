import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Timetable and exam calendar end to end: the Secretaria gives the first-year
 * turma EI1-M1 (no timetable in the seed) a weekly lesson, is stopped by a
 * room clash and then a docente clash with EI2-M1, and sets a test.
 */
test("the Secretaria builds a turma's timetable and sets a test, and clashes are refused", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/horarios");
  await expect(secretaria.getByRole("heading", { level: 1, name: "Horários e provas" })).toBeVisible();
  const row = secretaria.getByRole("row").filter({ hasText: "EI1-M1" });
  await expect(row.getByText(/sem horário/)).toBeVisible();
  await row.getByRole("link", { name: "EI1-M1" }).click();
  await expect(secretaria.getByRole("heading", { name: /Turma EI1-M1/ })).toBeVisible();

  // Monday 08:00 in Sala B-12 is EI2-M1's.
  const add = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Acrescentar ao horário" }) });
  const discipline = await add.getByLabel("Disciplina").locator("option:checked").innerText();
  await add.getByLabel("Dia").selectOption({ label: "Segunda" });
  await add.getByLabel("Início").fill("08:00");
  await add.getByLabel("Fim").fill("09:30");
  await add.getByLabel(/Sala/).fill("Sala B-12");
  await add.getByRole("button", { name: "Acrescentar ao horário" }).click();
  await expect(add.getByRole("alert")).toContainText("A sala Sala B-12 está ocupada");

  // Another room isn't enough: the same docente teaches EI2-M1 then. Saturday is free.
  await add.getByLabel(/Sala/).fill("Sala D-2");
  await add.getByRole("button", { name: "Acrescentar ao horário" }).click();
  await expect(add.getByRole("alert")).toContainText("O docente já dá");
  await add.getByLabel("Dia").selectOption({ label: "Sábado" });
  await add.getByRole("button", { name: "Acrescentar ao horário" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Aula acrescentada ao horário." })).toBeVisible();
  const week = secretaria.getByRole("region", { name: "Horário semanal" });
  await expect(week.getByText(discipline.replace(/ \(.*\)$/, "")).first()).toBeVisible();
  await expect(week.getByText("08:00–09:30")).toBeVisible();

  // A test for the same turma.
  const mark = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Marcar e avisar" }) });
  await mark.getByLabel("Disciplina").selectOption({ index: 1 });
  await mark.getByLabel("Data").fill("2030-01-21");
  await mark.getByLabel("Hora").fill("09:00");
  await mark.getByLabel(/Sala/).fill("Sala D-2");
  await mark.getByRole("button", { name: "Marcar e avisar" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Prova marcada" })).toBeVisible();
  await expect(secretaria.getByText("21/01/2030")).toBeVisible();
});
