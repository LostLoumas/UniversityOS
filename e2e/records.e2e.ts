import { expect, test } from "@playwright/test";
import { anonymous, demo, sessionAs, signIn } from "./helpers";

/**
 * After the audit: security headers and the health check, a person's own
 * password, the Secretaria correcting a student, the regulations per course,
 * and opening a recurso with its exam.
 */

test("pages carry the security headers, and the health check answers", async ({ browser }) => {
  const page = await anonymous(browser);
  const response = await page.goto("/entrar");
  const headers = response!.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("object-src 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-powered-by"]).toBeUndefined();

  const health = await page.request.get("/api/saude");
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ estado: "ok", migracao: expect.stringMatching(/^\d{4}_/) });
});

test("a docente changes their own password from the header, and the other sessions end", async ({ browser }) => {
  const { email, password } = demo("Docente");
  const other = await sessionAs(browser, "Docente");
  const docente = await sessionAs(browser, "Docente");
  await docente.getByRole("link", { name: /^A sua conta:/ }).click();
  await expect(docente).toHaveURL(/\/docente\/conta$/);
  await expect(docente.getByText(/Tem sessão iniciada em \d+ dispositivos/)).toBeVisible();

  const form = docente.locator("form").filter({ has: docente.getByRole("button", { name: "Alterar palavra-passe" }) });
  await form.getByLabel("Palavra-passe actual").fill("nao-e-esta-1");
  await form.getByLabel("Nova palavra-passe").fill("palavra-e2e-2026");
  await form.getByLabel("Repita a nova").fill("palavra-e2e-2026");
  await form.getByRole("button", { name: "Alterar palavra-passe" }).click();
  await expect(form.getByRole("alert")).toContainText("A palavra-passe actual não está certa.");

  await form.getByLabel("Palavra-passe actual").fill(password);
  await form.getByRole("button", { name: "Alterar palavra-passe" }).click();
  await expect(form.getByRole("status")).toContainText(/alterada/i);

  // The other browser was signed out; this one wasn't.
  await other.goto("/docente");
  await expect(other).toHaveURL(/\/entrar/);
  await docente.goto("/docente");
  await expect(docente).toHaveURL(/\/docente$/);

  // Put it back for the other tests.
  await signIn(other, email, "palavra-e2e-2026");
  await other.goto("/docente/conta");
  const back = other.locator("form").filter({ has: other.getByRole("button", { name: "Alterar palavra-passe" }) });
  await back.getByLabel("Palavra-passe actual").fill("palavra-e2e-2026");
  await back.getByLabel("Nova palavra-passe").fill(password);
  await back.getByLabel("Repita a nova").fill(password);
  await back.getByRole("button", { name: "Alterar palavra-passe" }).click();
  await expect(back.getByRole("status")).toContainText(/alterada/i);
});

test("the Secretaria finds a student to renew, and corrects a student's data", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes");
  await secretaria.getByRole("link", { name: "Por renovar" }).click();
  await expect(secretaria).toHaveURL(/filtro=por_renovar/);
  await expect(secretaria.getByText(/estudantes? sem matrícula em/)).toBeVisible();
  await secretaria.getByRole("link", { name: "Todos" }).click();
  await expect(secretaria).toHaveURL(/\/academico\/estudantes$/);

  await secretaria.getByLabel("Procurar estudante").fill("Edvânia");
  await secretaria.getByLabel("Procurar estudante").press("Enter");
  await expect(secretaria).toHaveURL(/q=Edv/);
  await secretaria.getByRole("link", { name: /Edvânia/ }).first().click();
  await secretaria.getByText("Corrigir dados pessoais").click();
  const form = secretaria.locator("form").filter({ has: secretaria.getByRole("button", { name: "Guardar correcções" }) });
  await form.getByLabel(/Bairro/).fill("Kilamba, Bloco Q");
  await form.getByRole("button", { name: "Guardar correcções" }).click();
  await expect(secretaria.getByRole("status")).toContainText("Dados corrigidos");

  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/notificacoes");
  await expect(student.getByText("Os seus dados foram corrigidos").first()).toBeVisible();
});

test("a regulation of its own for one disciplina, then a recurso from opening to the student's result", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/regulamento");
  await secretaria.getByLabel("Nome").fill("Disciplinas práticas");
  await secretaria.getByRole("button", { name: "Criar regulamento" }).click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Disciplinas práticas" })).toBeVisible();
  await secretaria.getByLabel("Nota final").selectOption("ponderada");
  await secretaria.getByRole("button", { name: "Guardar regulamento" }).click();
  await expect(secretaria.getByText(/Regulamento guardado/)).toBeVisible();
  await secretaria.locator("summary", { hasText: "Engenharia Informática" }).click();
  await secretaria.getByLabel(/Sistemas Operativos/).check();
  await secretaria.getByRole("button", { name: "Guardar onde se aplica" }).click();
  await expect(secretaria.getByText(/passam a seguir este regulamento/)).toBeVisible();
  await secretaria.goto("/academico/regulamento");
  await expect(secretaria.getByRole("link", { name: /Disciplinas práticas/ })).toContainText("recurso entra na média");

  // Estatística (1.º ano) is published, and the demo student failed it.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/pautas");
  const href = await student.getByRole("link", { name: /Estatística/ }).first().getAttribute("href");
  const sheetId = href!.split("/").at(-1);

  await secretaria.goto(`/academico/pautas/${sheetId}`);
  await expect(secretaria.getByRole("heading", { name: "Época de recurso" })).toBeVisible();
  // The exam is set as it opens: six days from now, 15:00 to 17:00, without a room.
  const opening = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Época de recurso" }) });
  const examDay = new Date(Date.now() + 6 * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Africa/Luanda" });
  await opening.getByLabel("Data do exame").fill(examDay);
  await opening.getByLabel("Hora").fill("15:00");
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Abrir pauta de recurso" }).click();
  await expect(secretaria).not.toHaveURL(new RegExp(sheetId!));
  const recursoUrl = secretaria.url();
  await expect(secretaria.getByText(/Época de recurso/).first()).toBeVisible();
  await expect(secretaria.getByText(/nota do exame da época de recurso/)).toBeVisible();

  // The demo's taxa de recurso (2 500 Kz) is charged to each admitted student; the pauta shows who hasn't paid.
  await expect(secretaria.getByText(/ainda não pag(ou|aram) a taxa de recurso/)).toBeVisible();
  // Due the day before the exam: five days from now.
  const luandaDay = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Africa/Luanda" });
  const shown = (iso: string) => iso.split("-").reverse().join("/");
  await expect(secretaria.getByRole("row").filter({ hasText: "Edvânia" })).toContainText(`Taxa por pagar até ${shown(luandaDay(5))}`);
  // Moved in Horários to nine days from now, the unpaid fees follow it: due a week from today, and each student is told with the exam's new date.
  // Estatística was last year's second semester.
  await secretaria.goto("/academico/horarios");
  await secretaria.getByLabel("Semestre").selectOption({ label: "2025/2026 · 2.º Semestre" });
  await secretaria.getByRole("button", { name: "Ver", exact: true }).click();
  await secretaria.getByRole("row").filter({ hasText: "EI1-M1" }).getByRole("link", { name: "EI1-M1" }).click();
  const recursoExam = secretaria.locator("details").filter({ has: secretaria.locator("summary", { hasText: /Estatística.*Época de recurso/ }) });
  await recursoExam.locator(":scope > summary").click();
  await recursoExam.getByLabel("Data", { exact: true }).fill(luandaDay(9));
  await recursoExam.getByRole("button", { name: "Guardar" }).click();
  await expect(secretaria.getByRole("status")).toContainText(/Prova alterada\..* taxas de exame por pagar mudaram de prazo com a prova/);
  await secretaria.goto(recursoUrl);
  await expect(secretaria.getByRole("row").filter({ hasText: "Edvânia" })).toContainText(`Taxa por pagar até ${shown(luandaDay(7))}`);
  const others = (await secretaria.locator("tbody tr td:nth-child(2)").allInnerTexts())
    .map((t) => t.split("\n")[0].trim())
    .filter((n) => !n.startsWith("Edvânia"));
  expect(others.length).toBeGreaterThan(0);
  const leaver = others[0];

  await secretaria.goto(`/academico/pautas/${sheetId}`);
  const recursoCard = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Época de recurso" }) });
  await expect(recursoCard.getByRole("link", { name: "Ver a pauta" })).toBeVisible();

  await student.goto("/estudante/notificacoes");
  await expect(student.getByText(/Admitido\(a\) à época de recurso: Estatística/).first()).toBeVisible();
  const [y, m, d] = examDay.split("-");
  await expect(student.getByText(`Exame: ${d}/${m}/${y}, das 15:00 às 17:00.`, { exact: false }).first()).toBeVisible();
  await expect(student.getByText(/^Passou para .*A taxa de recurso \(referência R20250147[0-9A-F]{6}, .*\) passa a ser paga na Tesouraria até /).first()).toContainText(
    `até ${shown(luandaDay(7))} (era ${shown(luandaDay(5))}).`,
  );
  // "Exames de recurso", or "Recurso e época especial" for a student also on Estatística's época especial (from especial-reasons).
  const recursos = (page: typeof student) =>
    page
      .locator("section.card")
      .filter({ has: page.getByRole("heading", { name: /^(Exames de recurso|Recurso e época especial)$/ }) })
      .getByRole("listitem")
      .filter({ hasText: "Estatística" })
      .filter({ hasText: "Época de recurso" });
  await student.goto("/estudante/notas");
  await expect(recursos(student)).toContainText("Taxa por pagar");
  await expect(recursos(student)).toContainText(/2\s500,00\sKz/);
  await expect(recursos(student).getByRole("button", { name: "Desistir do exame" })).toBeVisible();

  // The Tesouraria records her payment against that charge.
  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.getByLabel("Procurar estudante").fill("20250147");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  await cashier.getByRole("radio", { name: /Exame de recurso — Estatística/ }).check();
  await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
  await cashier.getByRole("button", { name: "Registar pagamento e emitir recibo" }).click();
  await expect(cashier.getByText(/registado no recibo RC-\d{4}\/\d{5}/)).toBeVisible();
  await student.reload();
  await expect(recursos(student)).toContainText("Taxa paga");

  // Another admitted student won't sit it: they withdraw, and their unpaid fee is cancelled.
  const [first, ...rest] = leaver.split(" ");
  const fold = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const other = await anonymous(browser);
  await signIn(other, `${fold(first)}.${fold(rest.at(-1)!)}@unipalanca.test`, demo("Estudante").password);
  await other.goto("/estudante/notas");
  other.once("dialog", (d) => d.accept());
  await recursos(other).getByRole("button", { name: "Desistir do exame" }).click();
  await expect(recursos(other)).toContainText(/Desistiu a \d{2}\/\d{2}\/\d{4}/);
  await expect(recursos(other)).toContainText("Taxa anulada");
  await secretaria.goto(recursoUrl);
  await expect(secretaria.getByRole("row").filter({ hasText: leaver })).toHaveCount(0);
  const withdrawnCard = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Desistiram do exame" }) });
  await expect(withdrawnCard).toContainText(leaver);
  await expect(withdrawnCard).toContainText("Pelo próprio, no portal");

  // Changed their mind: the Secretaria admits them again (charged anew), then records the withdrawal they ask for at the desk.
  secretaria.once("dialog", (d) => d.accept());
  await withdrawnCard.getByRole("listitem").filter({ hasText: leaver }).getByRole("button", { name: "Voltar a admitir" }).click();
  await expect(secretaria.getByRole("row").filter({ hasText: leaver })).toContainText("Taxa por pagar");
  await expect(withdrawnCard).toBeHidden();
  const withdrawFor = secretaria.locator("section.card").filter({ has: secretaria.getByRole("heading", { name: "Registar uma desistência" }) });
  await withdrawFor.getByRole("radio", { name: new RegExp(leaver) }).check();
  await withdrawFor.getByLabel("Motivo da desistência").fill("Pediu-a pessoalmente na Secretaria");
  secretaria.once("dialog", (d) => d.accept());
  await withdrawFor.getByRole("button", { name: "Registar a desistência" }).click();
  await expect(secretaria.getByRole("row").filter({ hasText: leaver })).toHaveCount(0);
  await expect(withdrawnCard).toContainText("Motivo: Pediu-a pessoalmente na Secretaria");
  await expect(withdrawnCard).toContainText("Registada por");
  await other.goto("/estudante/notificacoes");
  await expect(other.getByText(/Desistência registada: Estatística/).first()).toBeVisible();

  // Estatística's docente is Isabel Cassoma: she enters only the exam.
  const docente = await anonymous(browser);
  await signIn(docente, "isabel.cassoma@unipalanca.test", demo("Docente").password);
  await docente.goto(recursoUrl.replace("/academico/", "/docente/"));
  await expect(docente.getByText(/só os estudantes admitidos/)).toBeVisible();
  await expect(docente.getByText(/\(\d{8}\) desistiu do exame/)).toBeVisible();
  await expect(docente.getByText(/registou a desistência de \d{8}/)).toBeVisible();
  await expect(docente.getByRole("row").filter({ hasText: "Edvânia" })).not.toContainText("Taxa por pagar");
  if (others.length > 1) await expect(docente.getByText("Taxa por pagar").first()).toBeVisible();
  const continuous = docente.locator('input[aria-label^="Avaliação de "]').filter({ visible: true });
  const exams = docente.locator('input[aria-label^="Exame de "]').filter({ visible: true });
  const admitted = await exams.count();
  expect(admitted).toBeGreaterThan(0);
  await expect(continuous).toHaveCount(admitted);
  for (let i = 0; i < admitted; i++) await expect(continuous.nth(i)).toBeDisabled();
  for (let i = 0; i < admitted; i++) await exams.nth(i).fill("9");
  await docente.getByLabel(/^Exame de Edvânia/).filter({ visible: true }).fill("14");
  await docente.getByRole("button", { name: "Guardar notas" }).click();
  await expect(docente.getByText("Todas as notas lançadas.")).toBeVisible();
  await docente.getByRole("button", { name: "Submeter pauta" }).click();
  await docente.getByRole("button", { name: "Confirmar" }).click();
  await expect(docente.getByText(/Esta pauta já foi submetida/)).toBeVisible();

  // Validated and published, the recurso is the result in force: the exam alone, 14.
  await secretaria.goto(recursoUrl);
  await secretaria.getByRole("button", { name: "Validar pauta" }).click();
  await secretaria.getByRole("button", { name: "Publicar pauta" }).click();
  await expect(secretaria.getByRole("button", { name: "Publicar pauta" })).toBeHidden();
  await student.goto("/estudante/notas?vista=historico");
  const row = student.locator("tr", { hasText: "Estatística" });
  await expect(row).toContainText("Época de recurso");
  await expect(row).toContainText("14");
  await expect(row).toContainText("Aprovado");
});
