import { expect, test } from "@playwright/test";
import { anonymous, sessionAs } from "./helpers";

/**
 * Documents end to end: the Secretaria issues the certificado de notas the
 * demo student asked for (in preparation in the seed) and records its
 * collection; the student opens the digital copy; anyone can check its code.
 */

const STUDENT = "Edvânia Manuel Sebastião";

test("the Secretaria issues a requested certificate, the student prints it, and its code checks out publicly", async ({ browser }) => {
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/documentos");
  await expect(secretaria.getByRole("heading", { level: 1, name: "Pedidos de documentos" })).toBeVisible();
  const row = secretaria.getByRole("row").filter({ hasText: STUDENT }).filter({ hasText: "Certificado de notas" });
  await row.getByRole("link", { name: STUDENT }).click();
  await expect(secretaria.getByRole("heading", { level: 1, name: "Certificado de notas" })).toBeVisible();
  await expect(secretaria.getByText("Em preparação").first()).toBeVisible();

  // Issue it (the page asks first).
  secretaria.once("dialog", (d) => d.accept());
  await secretaria.getByRole("button", { name: "Emitir documento" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Documento emitido" })).toBeVisible();
  await expect(secretaria.getByText("Pronto a levantar").first()).toBeVisible();
  const paper = secretaria.locator("article").filter({ hasText: "Código de verificação" });
  await expect(paper.getByText(/Certifica-se que/)).toBeVisible();
  const code = (await paper.locator(".font-mono.tracking-wider").innerText()).trim();
  expect(code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);

  // The student sees it ready and opens the digital copy.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/documentos");
  const request = student.getByRole("listitem").filter({ hasText: "Certificado de notas" }).filter({ hasText: "Pronto a levantar" });
  await request.getByRole("link", { name: "Ver e imprimir" }).click();
  await expect(student.getByText(code)).toBeVisible();
  await expect(student.getByRole("button", { name: "Descarregar PDF" })).toBeVisible();

  // The original is handed over at the counter.
  await secretaria.getByRole("button", { name: "Registar levantamento" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Levantamento registado" })).toBeVisible();

  // Anyone holding the paper can check it.
  const verifier = await anonymous(browser);
  await verifier.goto("/verificar");
  await verifier.getByLabel("Código de verificação").fill(code);
  await verifier.getByRole("button", { name: "Verificar", exact: true }).click();
  await expect(verifier.getByRole("heading", { name: "Documento autêntico" })).toBeVisible();
  await expect(verifier.getByText("Certificado de notas")).toBeVisible();
  await expect(verifier.getByText("Edvânia M. S.")).toBeVisible();
  await expect(verifier.getByText(STUDENT)).toHaveCount(0); // never the full name

  // A docente can't open the queue: sent back to their own area.
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/academico/documentos");
  await expect(docente).toHaveURL(/\/docente$/);
});
