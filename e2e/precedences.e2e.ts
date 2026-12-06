import { expect, type Page, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Precedências: the Administração makes Bases de Dados I (EI202, 2.º ano)
 * require Estatística (EI106), which the demo student failed last year while
 * already taking Bases de Dados I. The Secretaria finds her flagged on the
 * list, her record and the pauta, waives the precedence with a reason (the
 * flag goes) and ends the waiver (it comes back); the precedence is then
 * taken off again, leaving the plan as seeded for the tests after this one.
 */

const STUDENT = "Edvânia Manuel Sebastião";

/** A disciplina's row on the plan (not the rows listing it among their possible precedências). */
const planRow = (admin: Page, code: string) => admin.locator("li").filter({ has: admin.locator(":scope > div > span > span.font-mono", { hasText: new RegExp(`^${code}$`) }) });

async function setRequires(admin: Page, tick: boolean) {
  await admin.goto("/admin/estrutura");
  await admin.locator("li").filter({ hasText: "Engenharia Informática" }).getByRole("link", { name: "Plano curricular →" }).click();
  const row = planRow(admin, "EI202");
  await row.getByText("Precedências", { exact: true }).click();
  const box = row.getByRole("checkbox", { name: /Estatística/ });
  await (tick ? box.check() : box.uncheck());
  await row.getByRole("button", { name: "Guardar precedências" }).click();
  await expect(row.getByText(/Precedências guardadas/)).toBeVisible();
}

test("a precedence set on the plan flags the students taking the disciplina without it", async ({ browser }) => {
  const admin = await sessionAs(browser, "Administração");
  await setRequires(admin, true);
  await admin.reload();
  await expect(planRow(admin, "EI202").getByText("Precedências: Estatística (EI106)")).toBeVisible();
  // Programação, of the first semester of the plan, can't have any.
  await expect(planRow(admin, "EI102")).toHaveCount(1);
  await expect(planRow(admin, "EI102").getByText("Precedências", { exact: true })).toHaveCount(0);

  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByRole("link", { name: "Sem precedência" }).click();
  await expect(secretaria).toHaveURL(/filtro=sem_precedencia/);
  await secretaria.getByRole("link", { name: STUDENT }).first().click();
  await expect(secretaria).toHaveURL(/\/academico\/estudantes\/[0-9a-f-]{36}$/);
  const record = secretaria.url();
  const card = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Precedências", exact: true }) });
  await expect(card).toContainText("Bases de Dados I");
  await expect(card).toContainText("Falta a precedência Estatística (EI106)");
  // Its pauta already has her grades: she stays, and the pauta says so.
  await expect(card).toContainText("Já tem notas ou presenças");

  await secretaria.goto("/academico?estado=validada");
  await secretaria.getByRole("link", { name: /Bases de Dados I\b/ }).first().click();
  await expect(secretaria.getByRole("row").filter({ hasText: STUDENT })).toContainText("Sem precedência: EI106");

  // A dispensa, with the reason: she is no longer flagged. Ended, she is again.
  await secretaria.goto(record);
  await card.getByText("Dispensar de precedências").click();
  await card.getByLabel("Disciplina").selectOption({ label: "Bases de Dados I (EI202) · falta EI106" });
  await card.getByLabel("Motivo da dispensa").fill("Equivalência a Estatística da universidade de origem");
  secretaria.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Dispensar" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Dispensado(a) das precedências");
  const waivers = card.getByRole("list", { name: "Dispensas" });
  await expect(waivers).toContainText("Motivo: Equivalência a Estatística da universidade de origem");
  await expect(card.getByRole("list", { name: "Inscrito(a) sem as precedências" })).toHaveCount(0);
  await secretaria.goto("/academico/estudantes?filtro=sem_precedencia");
  await expect(secretaria.getByRole("link", { name: STUDENT })).toHaveCount(0);

  await secretaria.goto(record);
  secretaria.once("dialog", (d) => d.accept());
  await waivers.getByRole("button", { name: "Terminar" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Dispensa terminada");
  await expect(card.getByRole("list", { name: "Inscrito(a) sem as precedências" })).toContainText("Bases de Dados I");

  await setRequires(admin, false);
  await secretaria.goto("/academico/estudantes?filtro=sem_precedencia");
  await expect(secretaria.getByText("Ninguém está inscrito sem as precedências")).toBeVisible();
});
