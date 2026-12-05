import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * A kind of document the administrator adds, with the university's own text:
 * a field the text can't use is refused; the student asks for it, the
 * Secretaria reads what it will say and issues it, the student's copy says
 * it with her data; then the administrator takes it off the list.
 */

const KIND = "Declaração para estágio";
const TEXT =
  "Declara-se, para efeitos de estágio, que {nome}, estudante n.º {numero}, frequenta o {ano} ano do curso de {curso}, turma {turma}, no ano lectivo {ano_lectivo}.";

test("a kind with its own text, from the administrator to the student's copy", async ({ browser }) => {
  const admin = await sessionAs(browser, "Administração");
  await admin.goto("/admin/definicoes/documentos");
  await expect(admin.getByRole("heading", { level: 1, name: "Definições da universidade" })).toBeVisible();
  const kinds = admin.getByRole("list", { name: "Documentos da universidade" });
  await expect(kinds.getByRole("listitem", { name: "Certificado de notas", exact: true })).toContainText("5 000,00 Kz");

  const form = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Criar documento" }) });
  await form.getByRole("textbox", { name: /^Nome/ }).fill(KIND);
  await form.getByRole("textbox", { name: /^Explicação/ }).fill("Para apresentar à entidade onde vai estagiar.");
  await form.getByRole("textbox", { name: /^Prazo indicativo/ }).fill("2");
  await form.getByRole("combobox", { name: /^O que diz/ }).selectOption("texto");
  await form.getByRole("textbox", { name: /^Texto/ }).fill(`${TEXT} Média: {media}.`);
  await form.getByRole("button", { name: "Criar documento" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "Corrija" })).toContainText("Campo desconhecido: {media}");
  await form.getByRole("textbox", { name: /^Texto/ }).fill(TEXT);
  await form.getByRole("button", { name: "Criar documento" }).click();
  const listed = kinds.getByRole("listitem", { name: KIND, exact: true });
  await expect(listed).toContainText("Texto próprio · 2 dias úteis · sem custo · nunca pedido");

  // The student settles what is overdue (nobody asks for documents in arrears), then asks for it.
  const cashier = await sessionAs(browser, "Tesouraria");
  await cashier.getByLabel("Procurar estudante").fill("20250147");
  await cashier.getByLabel("Procurar estudante").press("Enter");
  await cashier.getByRole("link", { name: "Edvânia Manuel Sebastião" }).click();
  await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  const account = cashier.url();
  const overdue = cashier.getByRole("radio", { name: /em atraso/ });
  for (let left = await overdue.count(); left > 0; left = await overdue.count()) {
    await overdue.first().check();
    await cashier.getByLabel("Meio de pagamento").selectOption("numerario");
    await cashier.getByRole("button", { name: "Registar pagamento e emitir recibo" }).click();
    await expect(cashier.getByText(/registado no recibo RC-\d{4}\/\d{5}/)).toBeVisible();
    await cashier.goto(account);
    await expect(cashier.getByRole("heading", { name: "Edvânia Manuel Sebastião" })).toBeVisible();
  }

  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/documentos");
  const option = student.locator("label").filter({ has: student.getByRole("radio") }).filter({ hasText: KIND });
  await expect(option).toContainText("Até 2 dias úteis.");
  await expect(option).toContainText("Sem custo");
  await option.getByRole("radio").check();
  await student.getByLabel("Para que efeito (opcional)").fill("estágio curricular de verão");
  await student.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(student.getByRole("status")).toContainText("Pedido enviado");

  // The Secretaria reads what it will say, then issues it.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/documentos");
  await secretaria.getByRole("row").filter({ hasText: KIND }).getByRole("link").first().click();
  await expect(secretaria.getByText("O documento vai dizer")).toBeVisible();
  await expect(secretaria.getByText(/^Declara-se, para efeitos de estágio, que Edvânia Manuel Sebastião, estudante n\.º 20250147, frequenta o \d\.º ano/)).toBeVisible();
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Emitir documento" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Documento emitido" })).toBeVisible();

  // The student's copy: the name, her data in the text, and what it is for.
  await student.reload();
  await student.getByRole("listitem").filter({ hasText: KIND }).getByRole("link", { name: "Ver e imprimir" }).click();
  const paper = student.locator("article").filter({ hasText: "Código de verificação" });
  await expect(paper.getByRole("heading", { name: KIND })).toBeVisible();
  await expect(paper).toContainText("que Edvânia Manuel Sebastião, estudante n.º 20250147");
  await expect(paper).toContainText("Esta declaração destina-se a: estágio curricular de verão.");
  await expect(paper).not.toContainText("{");

  // Asked for once: its model is locked, and it is retired rather than deleted.
  await admin.reload();
  await expect(listed).toContainText("pedido 1 vez");
  await listed.getByText("Alterar").click();
  await expect(listed.getByRole("combobox", { name: /^O que diz/ })).toBeDisabled();
  await expect(listed.getByRole("button", { name: "Apagar" })).toHaveCount(0);
  admin.once("dialog", (d) => d.accept());
  await listed.getByRole("button", { name: "Retirar da lista" }).click();
  await expect(listed.getByText("Retirado", { exact: true })).toBeVisible();
  await student.goto("/estudante/documentos");
  await expect(student.locator("label").filter({ has: student.getByRole("radio") }).filter({ hasText: KIND })).toHaveCount(0);
});
