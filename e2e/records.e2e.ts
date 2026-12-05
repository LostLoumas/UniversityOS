import { expect, test } from "@playwright/test";
import { anonymous, demo, sessionAs, signIn } from "./helpers";

/**
 * After the audit: security headers and the health check, a person's own
 * password, the Secretaria correcting a student, the regulations per course,
 * and opening a recurso.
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
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Abrir pauta de recurso" }).click();
  await expect(secretaria).not.toHaveURL(new RegExp(sheetId!));
  const recursoUrl = secretaria.url();
  await expect(secretaria.getByText(/Época de recurso/).first()).toBeVisible();
  await expect(secretaria.getByText(/nota do exame da época de recurso/)).toBeVisible();

  await secretaria.goto(`/academico/pautas/${sheetId}`);
  await expect(secretaria.getByRole("link", { name: "Ver a pauta" })).toBeVisible();

  await student.goto("/estudante/notificacoes");
  await expect(student.getByText(/Admitido\(a\) à época de recurso: Estatística/).first()).toBeVisible();

  // Estatística's docente is Isabel Cassoma: she enters only the exam.
  const docente = await anonymous(browser);
  await signIn(docente, "isabel.cassoma@unipalanca.test", demo("Docente").password);
  await docente.goto(recursoUrl.replace("/academico/", "/docente/"));
  await expect(docente.getByText(/só os estudantes admitidos/)).toBeVisible();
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
