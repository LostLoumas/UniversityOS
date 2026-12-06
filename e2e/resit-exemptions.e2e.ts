import { expect, test } from "@playwright/test";
import { anonymous, demo, sessionAs, signIn } from "./helpers";

/**
 * Exemptions from the resit fees, on the época especial of Estatística opened
 * by especial-reasons (its students each charged the 2 000 Kz fee): the
 * Secretaria waives one student's fee on the pauta with a reason, and exempts
 * the other on their record, which waives what they owe; the list in
 * Propinas shows who is exempt, and the exemption can end.
 */

test("the Secretaria waives a fee on the pauta and exempts a student on their record", async ({ browser }) => {
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/pautas");
  // Estatística's published pautas: the época normal's and (from records) the recurso's. The época normal's offers the especial.
  await expect(student.getByRole("link", { name: /Estatística/ }).first()).toBeVisible();
  const hrefs = await student.getByRole("link", { name: /Estatística/ }).evaluateAll((els) => els.map((e) => e.getAttribute("href")!));

  const secretaria = await sessionAs(browser, "Área Académica");
  const especialCard = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Época especial" }) });
  for (const href of hrefs) {
    await secretaria.goto(`/academico/pautas/${href.split("/").at(-1)}`);
    const offers = await especialCard
      .waitFor({ timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (offers) break;
  }
  await especialCard.getByRole("link", { name: "Ver a pauta" }).click();
  await expect(secretaria.getByText(/ainda não pagaram a taxa da época especial/)).toBeVisible();
  const especialUrl = secretaria.url();
  const owing = secretaria.getByRole("row").filter({ hasText: "Taxa por pagar" });
  const names = (await owing.locator("td:nth-child(2)").allInnerTexts()).map((t) => t.split("\n")[0].trim());
  expect(names.length).toBeGreaterThanOrEqual(2);
  const [waived, exempt] = names;

  // One fee waived on the pauta, with the reason.
  const waive = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Isentar da taxa" }) });
  await waive.getByRole("radio", { name: new RegExp(waived) }).check();
  await waive.getByLabel("Motivo da isenção").fill("Bolseiro(a) da instituição");
  secretaria.once("dialog", (d) => d.accept());
  await waive.getByRole("button", { name: "Isentar da taxa" }).click();
  await expect(waive.getByText(`${waived} ficou isento(a) da taxa`)).toBeVisible();
  await secretaria.reload();
  await expect(secretaria.getByRole("row").filter({ hasText: waived })).toContainText("Taxa isenta");

  // The student is told, and sees it under Notas.
  const [first, ...rest] = waived.split(" ");
  const fold = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const them = await anonymous(browser);
  await signIn(them, `${fold(first)}.${fold(rest.at(-1)!)}@unipalanca.test`, demo("Estudante").password);
  await them.goto("/estudante/notificacoes");
  await expect(them.getByText(/Taxa isenta: Estatística/).first()).toBeVisible();
  await them.goto("/estudante/notas");
  await expect(them.getByRole("listitem").filter({ hasText: "Época especial" }).filter({ hasText: "Estatística" })).toContainText("Isenção: Bolseiro(a) da instituição");

  // The other is exempted on their record: what they owe is waived, and Propinas lists them.
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByLabel("Procurar estudante").fill(exempt);
  await secretaria.getByLabel("Procurar estudante").press("Enter");
  await secretaria.getByRole("link", { name: exempt }).first().click();
  const fees = secretaria.locator("section.card, div.card").filter({ has: secretaria.getByRole("heading", { name: "Taxas de exame" }) });
  await fees.getByLabel("Motivo da isenção").fill("Filho(a) de funcionário da instituição");
  secretaria.once("dialog", (d) => d.accept());
  await fees.getByRole("button", { name: "Isentar das taxas" }).click();
  await expect(secretaria.getByRole("status")).toContainText("as que tinha por pagar foram anuladas");
  await expect(fees).toContainText("Motivo: Filho(a) de funcionário da instituição");
  const studentUrl = secretaria.url().split("?")[0];

  await secretaria.goto("/academico/propinas");
  const list = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Isentos das taxas de exame" }) });
  await expect(list).toContainText(exempt);
  await expect(list).toContainText("Filho(a) de funcionário da instituição");

  await secretaria.goto(especialUrl);
  await expect(secretaria.getByRole("row").filter({ hasText: exempt })).toContainText("Taxa isenta");
  await expect(secretaria.getByRole("row").filter({ hasText: waived })).toContainText("Taxa isenta");

  // Ended: from the next admission the fees are charged again.
  await secretaria.goto(studentUrl);
  secretaria.once("dialog", (d) => d.accept());
  await fees.getByRole("button", { name: "Terminar a isenção" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Isenção terminada");
  await secretaria.goto("/academico/propinas");
  await expect(list).toContainText("Nenhum estudante isento.");
});
