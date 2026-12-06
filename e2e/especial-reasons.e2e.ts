import { expect, test } from "@playwright/test";
import { anonymous, demo, sessionAs, signIn } from "./helpers";

/**
 * The época especial of Estatística (1.º ano, published with students who
 * failed): the Secretaria admits two students, each with the reason (refused
 * without one), then a third once the pauta is open; the reasons show on the
 * Secretaria's pauta and in the activity log, not on the docente's.
 * The demo student is left out: the recurso test follows her result.
 */

test("students are admitted to the época especial with the reason, shown to the Secretaria only", async ({ browser }) => {
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/pautas");
  const href = await student.getByRole("link", { name: /Estatística/ }).first().getAttribute("href");
  const sheetId = href!.split("/").at(-1);

  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto(`/academico/pautas/${sheetId}`);
  const card = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Época especial" }) });
  await expect(card.getByRole("button", { name: "Abrir pauta da época especial" })).toBeVisible();
  const ticks = card.getByRole("checkbox", { name: /^Admitir / });
  const names = (await ticks.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.replace(/^Admitir /, "")))).filter(
    (n) => !n.startsWith("Edvânia"),
  );
  expect(names.length).toBeGreaterThanOrEqual(3);
  const [first, second, third] = names;

  // A student ticked without a reason: refused, saying who.
  await card.getByRole("checkbox", { name: `Admitir ${first}` }).check();
  secretaria.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Abrir pauta da época especial" }).click();
  await expect(card.getByRole("alert").filter({ hasText: "Indique o motivo" })).toContainText(`${first}: Escolha o motivo da admissão.`);

  await card.getByLabel(`Motivo de ${first}`).selectOption({ label: "Trabalhador-estudante" });
  await card.getByRole("checkbox", { name: `Admitir ${second}` }).check();
  await card.getByLabel(`Motivo de ${second}`).selectOption({ label: "Outro motivo" });
  await card.getByLabel(`Observação sobre ${second}`).fill("Missão de serviço em Cabinda");
  secretaria.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Abrir pauta da época especial" }).click();
  await expect(secretaria).not.toHaveURL(new RegExp(sheetId!));
  const especialUrl = secretaria.url();
  await expect(secretaria.getByText(/Época especial/).first()).toBeVisible();
  await expect(secretaria.getByRole("row").filter({ hasText: first })).toContainText("Trabalhador-estudante");
  await expect(secretaria.getByRole("row").filter({ hasText: second })).toContainText("Outro motivo · Missão de serviço em Cabinda");

  // One more, while the docente hasn't submitted it.
  const admit = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Admitir à época especial" }) });
  await admit.getByRole("radio", { name: new RegExp(third) }).check();
  await admit.getByLabel("Motivo de o estudante escolhido").selectOption({ label: "Finalista" });
  await admit.getByRole("button", { name: "Admitir à época especial" }).click();
  await expect(admit.getByRole("status")).toContainText(`${third} foi admitido(a) à época especial`);
  await expect(secretaria.getByRole("row").filter({ hasText: third })).toContainText("Finalista");

  // And taken off again, before the docente enters the exam: the reason stays on record.
  const remove = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Retirar da pauta" }) });
  await remove.getByRole("radio", { name: new RegExp(third) }).check();
  await remove.getByLabel("Motivo da saída").fill("Admitido por engano: tinha aprovação na época normal");
  secretaria.once("dialog", (d) => d.accept());
  await remove.getByRole("button", { name: "Retirar da pauta" }).click();
  await expect(remove.getByRole("status")).toContainText(`${third} foi retirado(a) da pauta`);
  await expect(secretaria.getByRole("row").filter({ hasText: third })).toHaveCount(0);
  const removed = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Retirados da pauta" }) });
  await expect(removed).toContainText(third);
  await expect(removed).toContainText("Motivo: Admitido por engano: tinha aprovação na época normal");

  // The docente (Isabel Cassoma) sees the two students left and that one was taken off, not why.
  const docente = await anonymous(browser);
  await signIn(docente, "isabel.cassoma@unipalanca.test", demo("Docente").password);
  await docente.goto(especialUrl.replace("/academico/", "/docente/"));
  for (const n of [first, second]) await expect(docente.getByLabel(new RegExp(`^Exame de ${n}`)).filter({ visible: true })).toBeVisible();
  await expect(docente.getByLabel(new RegExp(`^Exame de ${third}`))).toHaveCount(0);
  await expect(docente.getByText(/retirou da pauta \d{8}/)).toBeVisible();
  await expect(docente.getByText("Admitido por engano")).toHaveCount(0);
  await expect(docente.getByText("Trabalhador-estudante")).toHaveCount(0);
  await expect(docente.getByText("Missão de serviço em Cabinda")).toHaveCount(0);

  // The activity log counts the reasons.
  const admin = await sessionAs(browser, "Administração");
  await admin.goto("/admin/actividade");
  await expect(admin.getByText(/Abriu a pauta da época especial de Estatística .* \(1 × trabalhador-estudante, 1 × outro motivo\)/).first()).toBeVisible();
  await expect(admin.getByText(new RegExp(`Admitiu ${third} .* à época especial de Estatística .*: finalista`)).first()).toBeVisible();
  await expect(admin.getByText(new RegExp(`Retirou ${third} .* da época especial de Estatística .*Motivo: Admitido por engano`)).first()).toBeVisible();
});
