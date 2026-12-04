import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Timetable and exam calendar end to end: the Secretaria gives the first-year
 * turma EI1-M1 (no timetable in the seed) a weekly lesson, is stopped by a
 * room clash and then a docente clash with EI2-M1, sets a test and prints the
 * timetable. Then rooms and docentes' availability.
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
  await add.getByLabel(/Sala/).selectOption({ label: "Sala B-12 (Bloco B) · 40 lugares" });
  await add.getByRole("button", { name: "Acrescentar ao horário" }).click();
  await expect(add.getByRole("alert")).toContainText("A sala Sala B-12 está ocupada");

  // Another room isn't enough: the same docente teaches EI2-M1 then. Saturday is free.
  await add.getByLabel(/Sala/).selectOption({ label: "Sala D-2 (Bloco D) · 30 lugares" });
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
  await mark.getByLabel(/Sala/).selectOption({ label: "Sala D-2 (Bloco D) · 30 lugares" });
  // Two docentes watch over it (whichever teaches the discipline is there anyway and drops off the list).
  await mark.getByText("Vigilantes", { exact: true }).click();
  await mark.getByLabel("Mateus Kiala").check();
  await mark.getByLabel("Joaquim Lutonda").check();
  await mark.getByRole("button", { name: "Marcar e avisar" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Prova marcada" })).toBeVisible();
  await expect(secretaria.getByText("21/01/2030").first()).toBeVisible();
  await expect(secretaria.getByText(/^Vigilância: /).first()).toBeVisible();

  // On paper: only the timetable, laid out by day.
  await secretaria.emulateMedia({ media: "print" });
  await expect(secretaria.getByRole("heading", { name: "Horário da turma EI1-M1" })).toBeVisible();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Horários e provas" })).toBeHidden();
  await secretaria.emulateMedia({ media: "screen" });
});

test("rooms are kept by the Secretaria, and docentes say when they can't teach", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/horarios/salas");
  const add = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Acrescentar sala" }) });
  await add.getByLabel("Nome").fill("sala b-12");
  await add.getByLabel("Lugares").fill("30");
  await add.getByRole("button", { name: "Acrescentar sala" }).click();
  await expect(add.getByRole("alert")).toContainText("Já existe uma sala com este nome");
  await add.getByLabel("Nome").fill("Lab. Electrónica");
  await add.getByLabel("Tipo").selectOption({ label: "Laboratório" });
  await add.getByLabel(/Edifício/).fill("Bloco F");
  await add.getByLabel("Faculdade").selectOption({ label: "Faculdade de Engenharia" });
  await add.getByLabel("Computadores").check();
  await add.getByRole("button", { name: "Acrescentar sala" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Sala acrescentada" })).toBeVisible();
  const listed = secretaria.getByRole("list", { name: "Salas" }).getByRole("listitem").filter({ hasText: "Lab. Electrónica" });
  await expect(listed).toContainText("Laboratório · Bloco F · Faculdade de Engenharia");
  await expect(listed.getByLabel("Equipamento")).toHaveText("Computadores");

  // The docente sees their week and blocks Thursday afternoons.
  const docente = await sessionAs(browser, "Docente");
  await docente.getByRole("link", { name: "Horário" }).first().click();
  await expect(docente.getByRole("heading", { level: 1, name: "O seu horário" })).toBeVisible();
  await expect(docente.getByRole("region", { name: "Aulas da semana" }).getByText(/Turma EI2-M1/).first()).toBeVisible();
  await expect(docente.getByRole("list", { name: "Períodos indisponíveis" })).toContainText("Investigação");
  const block = docente.locator("form").filter({ has: docente.getByRole("button", { name: "Registar" }) });
  await block.getByRole("combobox", { name: /^Dia/ }).selectOption({ label: "Quinta" });
  await block.getByLabel("Das", { exact: true }).fill("14:00");
  await block.getByLabel("Às", { exact: true }).fill("18:00");
  await block.getByLabel(/Motivo/).fill("Conselho científico");
  await block.getByRole("button", { name: "Registar" }).click();
  await expect(docente.getByRole("status").filter({ hasText: "Registado" })).toBeVisible();
  await expect(docente.getByRole("list", { name: "Períodos indisponíveis" })).toContainText("Conselho científico");

  // And one day only: the day of the week gives way to a date.
  await block.getByLabel("Quando").selectOption({ label: "Só numa data" });
  await block.getByLabel("Data", { exact: true }).fill("2030-03-05");
  await block.getByLabel("Das", { exact: true }).fill("08:00");
  await block.getByLabel("Às", { exact: true }).fill("12:00");
  await block.getByLabel(/Motivo/).fill("Júri de mestrado");
  await block.getByRole("button", { name: "Registar" }).click();
  await expect(docente.getByRole("list", { name: "Períodos indisponíveis" })).toContainText("05/03/2030 (terça)");

  // The Secretaria sees it among the docentes' availability.
  await secretaria.goto("/academico/horarios/docentes");
  const row = secretaria.getByRole("row").filter({ hasText: "Mateus Kiala" });
  await expect(row).toContainText("Quinta, 14:00–18:00");
  await expect(row).toContainText("Conselho científico");
});

test("on a phone, staff reach their area's pages and their other areas", async ({ browser }) => {
  const docente = await sessionAs(browser, "Docente");
  await docente.setViewportSize({ width: 375, height: 812 });
  await docente.getByRole("link", { name: "Horário" }).first().click();
  await expect(docente.getByRole("heading", { level: 1, name: "O seu horário" })).toBeVisible();
  await expect(docente.getByRole("navigation", { name: "Páginas da área" }).getByRole("link", { name: "Horário" })).toHaveAttribute("aria-current", "page");

  // The administrator's other areas are behind a menu on narrow screens.
  const admin = await sessionAs(browser, "Administração");
  await admin.setViewportSize({ width: 375, height: 812 });
  await admin.getByLabel("Mudar de área").click();
  await admin.getByRole("navigation", { name: "Áreas disponíveis" }).getByRole("link", { name: /Área Académica/ }).click();
  await expect(admin).toHaveURL(/\/academico/);
  await expect(admin.getByRole("navigation", { name: "Áreas disponíveis" })).toBeHidden();
});
