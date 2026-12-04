import { expect, test } from "@playwright/test";
import { anonymous, demo, sessionAs, signIn } from "./helpers";

/**
 * The paths a university can't run without, end to end in a real browser on
 * a fresh demo university: signing in, registering and activating a student,
 * publishing a pauta, and the Tesouraria from payment to public receipt check.
 */

test.describe("signing in", () => {
  const HOMES = [
    ["Estudante", "/estudante"],
    ["Docente", "/docente"],
    ["Área Académica", "/academico"],
    ["Tesouraria", "/tesouraria"],
    ["Administração", "/admin"],
  ] as const;

  for (const [label, home] of HOMES) {
    test(`${label} lands in their own area`, async ({ page }) => {
      const { email, password } = demo(label);
      await signIn(page, email, password);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });
  }

  test("a wrong password is refused without saying which part was wrong", async ({ page }) => {
    await page.goto("/entrar");
    await page.getByLabel("Email institucional").fill(demo("Estudante").email);
    await page.getByLabel("Palavra-passe").fill("errada-de-proposito");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByText("Email ou palavra-passe incorrectos.")).toBeVisible();
    await expect(page).toHaveURL(/\/entrar/);
  });
});

test("the Secretaria registers a student, who activates the account and signs in", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/estudantes/novo");
  await secretaria.getByLabel("Nome completo").fill("Teresa Ponta Final");
  await secretaria.getByLabel("N.º do BI").fill("009876543LA021");
  await secretaria.getByLabel("Data de nascimento").fill("15/03/2005");
  await secretaria.getByLabel("Género").selectOption("F");
  await secretaria.getByLabel("Telefone").fill("923 555 010");
  await secretaria.getByLabel("Município").fill("Viana");
  await secretaria.getByRole("button", { name: "Registar estudante" }).click();

  await expect(secretaria.getByText("Teresa Ponta Final", { exact: true }).first()).toBeVisible();
  const spelled = await secretaria.locator('[aria-label^="Código "]').getAttribute("aria-label");
  const code = spelled!.replace(/^Código /, "").replace(/ /g, "");
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const slip = await secretaria.locator("main").innerText();
  const studentNumber = slip.match(/\b(20\d{6})\b/)![1];
  const email = slip.match(/[\w.-]+@[\w.-]+\.\w+/)![0];

  // The student, at home, with the printed slip.
  const student = await anonymous(browser);
  await student.goto("/ativar");
  // (The password hint also mentions the "n.º de estudante": match the label's start.)
  await student.getByRole("textbox", { name: /^N\.º de estudante/ }).fill(studentNumber);
  await student.getByLabel("N.º do BI").fill("009876543LA021");
  await student.getByLabel("Código de activação").fill(code);
  await student.getByLabel("Nova palavra-passe").fill("teste-ponta-2026");
  await student.getByLabel("Confirmar palavra-passe").fill("teste-ponta-2026");
  await student.getByRole("button", { name: "Activar conta e entrar" }).click();
  await expect(student).toHaveURL(/\/estudante$/);

  // From then on the institutional email on the slip and the chosen password sign in.
  const later = await anonymous(browser);
  await signIn(later, email, "teste-ponta-2026");
  await expect(later).toHaveURL(/\/estudante$/);
});

test("a submitted pauta is validated and published", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico?estado=submetida");
  await secretaria.locator('main a[href^="/academico/pautas/"]').first().click();
  const discipline = (await secretaria.getByRole("heading", { level: 1 }).innerText()).trim();

  await secretaria.getByRole("button", { name: "Validar pauta" }).click();
  await secretaria.getByRole("button", { name: "Publicar pauta" }).click();
  await expect(secretaria.getByRole("button", { name: "Publicar pauta" })).toBeHidden();

  await secretaria.goto("/academico?estado=publicada");
  await expect(secretaria.locator("main").getByText(discipline).first()).toBeVisible();
});

test("the Tesouraria records a payment, the receipt checks out publicly, the student sees it, and a reversal shows everywhere", async ({
  browser,
}) => {
  const cashier = await sessionAs(browser, "Tesouraria");
  await expect(cashier).toHaveURL(/\/tesouraria$/);

  // Find the student and record a cash payment on the first open charge.
  await cashier.getByLabel("Procurar estudante").fill("Edvânia");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  await expect(cashier.getByLabel("Valor recebido (Kz)")).not.toHaveValue("");
  await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
  await cashier.getByRole("button", { name: "Registar pagamento e emitir recibo" }).click();

  // The receipt, printable, with its number and verification code.
  await expect(cashier).toHaveURL(/\/tesouraria\/recibos\/.+\?registado=1$/);
  await expect(cashier.getByText(/registado no recibo RC-\d{4}\/\d{5}/)).toBeVisible();
  const receiptNumber = (await cashier.locator("article header .font-mono").innerText()).trim();
  const code = (await cashier.locator("article footer .font-mono").innerText()).trim();
  expect(code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  await cashier.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => void w.printed++;
  });
  await cashier.getByRole("button", { name: "Imprimir recibo" }).click();
  expect(await cashier.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

  // Anyone can check it, without signing in, and sees nothing personal.
  const verifier = await anonymous(browser);
  await verifier.goto("/verificar");
  await verifier.getByLabel("Código de verificação").fill(code.toLowerCase().replace(/-/g, " "));
  await verifier.getByRole("button", { name: "Verificar", exact: true }).click();
  await expect(verifier.getByRole("heading", { name: "Recibo válido" })).toBeVisible();
  await expect(verifier.getByText(receiptNumber)).toBeVisible();
  await expect(verifier.getByText("Edvânia M. S.")).toBeVisible();
  await expect(verifier.getByText("20250147")).toHaveCount(0);

  // The student sees the receipt and is told about it.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/propinas?vista=historico");
  await expect(student.getByText(receiptNumber)).toBeVisible();
  await student.goto("/estudante/notificacoes");
  await expect(student.getByText(receiptNumber).first()).toBeVisible();

  // The head of the Tesouraria reverses it: the receipt, the public check and the day's closing all say so.
  cashier.once("dialog", (d) => d.accept());
  // Next keeps the account page mounted, hidden, for instant back navigation: only the visible form counts.
  await cashier.getByLabel("Motivo").filter({ visible: true }).fill("Registado no estudante errado");
  await cashier.getByRole("button", { name: "Anular pagamento" }).click();
  await expect(cashier.getByText("Este recibo não é válido.")).toBeVisible();

  await verifier.reload();
  await expect(verifier.getByRole("heading", { name: "Recibo anulado" })).toBeVisible();

  await cashier.goto("/tesouraria/caixa");
  const row = cashier.getByRole("row").filter({ hasText: receiptNumber }).first();
  await expect(row).toContainText("Anulado");

  // The debtors list downloads for the Tesouraria only.
  const csv = await cashier.request.get("/tesouraria/dividas/csv");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect((await verifier.request.get("/tesouraria/dividas/csv")).status()).toBe(403);
});
