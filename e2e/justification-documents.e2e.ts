import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * A justification request with a document: the student's form refuses a file
 * too big before sending and the server refuses one that only pretends to be
 * a PDF; the atestado goes with the request, another is added and taken back;
 * the Secretaria opens it (served as a PDF, not cached, not framable, and
 * logged), and nobody else can.
 */

const STUDENT = "Edvânia Manuel Sebastião";
const DISCIPLINE = "Sistemas Operativos";
const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n"), Buffer.alloc(3000, 0x20), Buffer.from("\n%%EOF\n")]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

test("a student sends an atestado with the request, and only the Secretaria opens it", async ({ browser }) => {
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/presencas");
  await student.getByRole("link", { name: new RegExp(DISCIPLINE) }).click();
  await expect(student.getByRole("heading", { level: 1, name: DISCIPLINE })).toBeVisible();

  // A falta from the seed, not yet asked about.
  const open = student.getByRole("listitem").filter({ has: student.getByText("Pedir justificação desta falta") }).first();
  const day = (await open.locator("p.font-medium").first().innerText()).trim();
  const lesson = student.getByRole("listitem").filter({ hasText: day });
  await lesson.getByText("Pedir justificação desta falta").click();
  await lesson.getByLabel("Motivo da falta").fill("Estive doente com paludismo; junto o atestado do centro de saúde.");
  const picker = lesson.getByLabel("Documentos (opcional)");

  // Too big: the form says so and sends nothing.
  await picker.setInputFiles({ name: "digitalizacao.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(5 * 1024 * 1024, 0x25) });
  await expect(lesson.getByRole("alert").filter({ hasText: "o máximo é 4,0 MB" })).toBeVisible();
  await lesson.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(lesson.getByText("Em análise")).toHaveCount(0);

  // A page that only calls itself a PDF: the server reads it and refuses it.
  await picker.setInputFiles({ name: "atestado.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
  await lesson.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(lesson.getByRole("alert").filter({ hasText: "só se aceitam PDF, JPEG ou PNG" })).toBeVisible();

  await picker.setInputFiles({ name: "Atestado médico.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(lesson.getByText(/Atestado médico\.pdf \(\d+ KB\)/)).toBeVisible();
  await lesson.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(lesson.getByText("Em análise")).toBeVisible();
  const documents = lesson.getByRole("list", { name: "Documentos do pedido" });
  await expect(documents.getByRole("link", { name: /Atestado médico\.pdf/ })).toBeVisible();

  // Another one, added later, then taken back.
  await lesson.getByText("Juntar outro documento").click();
  await lesson.getByLabel(/^Documento(?!s)/).setInputFiles({ name: "receita.png", mimeType: "image/png", buffer: png });
  await lesson.getByRole("button", { name: "Juntar ao pedido" }).click();
  await expect(documents.getByRole("link", { name: /receita\.png/ })).toBeVisible();
  await expect(lesson.getByText("receita.png (1 KB)")).toHaveCount(0);
  student.once("dialog", (d) => d.accept());
  await documents.getByRole("listitem").filter({ hasText: "receita.png" }).getByRole("button", { name: "Retirar" }).click();
  await expect(documents.getByRole("link", { name: /receita\.png/ })).toHaveCount(0);
  await expect(documents.getByRole("listitem")).toHaveCount(1);

  // The Secretaria sees it with the request and opens it.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/presencas/justificacoes");
  const request = secretaria.getByRole("listitem").filter({ hasText: STUDENT }).filter({ hasText: "paludismo" });
  const link = request.getByRole("link", { name: /Atestado médico\.pdf/ });
  await expect(link).toHaveAttribute("target", "_blank");
  const href = (await link.getAttribute("href"))!;
  const served = await secretaria.request.get(href);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("application/pdf");
  expect(served.headers()["x-content-type-options"]).toBe("nosniff");
  expect(served.headers()["cache-control"]).toContain("no-store");
  expect(served.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(served.headers()["content-disposition"]).toContain("filename*=UTF-8''Atestado%20m%C3%A9dico.pdf");
  expect((await served.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // The docente of the disciplina can't, nor can someone signed out.
  const docente = await sessionAs(browser, "Docente");
  expect((await docente.request.get(href)).status()).toBe(404);
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(new URL(href, secretaria.url()).toString())).status()).toBe(404);
  await anonymous.close();

  // The opening is in the activity log.
  const admin = await sessionAs(browser, "Administração");
  await admin.goto("/admin/actividade");
  await expect(admin.getByText(`Abriu um documento da justificação de ${STUDENT}`).first()).toBeVisible();
});
