import { expect, test } from "@playwright/test";
import { sessionAs } from "./helpers";

/**
 * Attendance end to end on a fresh demo university: the docente opens a
 * lesson, takes the roll, saves a draft, submits; the student sees the
 * absence and asks for it to be justified; the Secretaria accepts; a later
 * correction by the docente needs a reason. Matemática Discreta (EI204) is
 * the demo docente's; its Friday slot has no lessons in the seed.
 */

const LESSON = { iso: "2026-11-20", shown: "20/11/2026" };
const STUDENT = "Edvânia Manuel Sebastião";

test("a lecturer takes the roll, the student asks for a justification, the Secretaria accepts it", async ({ browser }) => {
  const docente = await sessionAs(browser, "Docente");
  await docente.goto("/docente/presencas");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  await expect(docente.getByRole("heading", { level: 1, name: "Matemática Discreta" })).toBeVisible();

  // Open the lesson's roll call from the "register a lesson" form.
  const form = docente.locator("details").filter({ hasText: "Registar uma aula" }).filter({ visible: true });
  if (!(await form.evaluate((d) => (d as HTMLDetailsElement).open))) await form.locator("summary").click();
  await form.getByLabel("Data").fill(LESSON.iso);
  await form.getByLabel("Início").fill("08:00");
  await form.getByLabel("Sumário").fill("Relações de equivalência");
  await form.getByRole("button", { name: "Abrir folha de presenças" }).click();
  await expect(docente).toHaveURL(/\/docente\/presencas\/aulas\/[0-9a-f-]{36}$/);
  await expect(docente.getByRole("heading", { level: 1 })).toContainText(LESSON.shown);
  await expect(docente.getByText("Rascunho", { exact: true }).first()).toBeVisible();

  // Nothing can be submitted until everyone is marked.
  const submit = docente.getByRole("button", { name: "Submeter presenças" });
  await expect(submit).toBeDisabled();

  // The demo student was absent; everybody else present. Save as a draft first.
  await docente.getByRole("group", { name: `Presença de ${STUDENT}` }).getByRole("button", { name: "Falta", exact: true }).click();
  await docente.getByRole("button", { name: "Guardar rascunho" }).click();
  await expect(docente.getByText("Guardado.")).toBeVisible();
  await docente.getByRole("button", { name: "Marcar os restantes como presentes" }).click();
  await expect(docente.getByText(/por marcar/)).toHaveCount(0);

  await submit.click();
  await docente.getByRole("button", { name: "Confirmar" }).click();
  await expect(docente.getByText("Presenças submetidas. Os estudantes já as vêem no portal.")).toBeVisible();
  await docente.reload();
  await expect(docente.getByText("Submetida", { exact: true }).first()).toBeVisible();
  await expect(docente.getByText("submeteu as presenças")).toBeVisible();

  // The same lesson can't be opened twice.
  await docente.goto("/docente/presencas");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  const again = docente.locator("details").filter({ hasText: "Registar uma aula" }).filter({ visible: true });
  if (!(await again.evaluate((d) => (d as HTMLDetailsElement).open))) await again.locator("summary").click();
  await again.getByLabel("Data").fill(LESSON.iso);
  await again.getByLabel("Início").fill("08:00");
  await again.getByRole("button", { name: "Abrir folha de presenças" }).click();
  await expect(again.getByText(/Já existe a aula de 20\/11\/2026/)).toBeVisible();

  // The student sees the absence and asks for it to be justified.
  const student = await sessionAs(browser, "Estudante");
  await student.goto("/estudante/presencas");
  await student.getByRole("link", { name: /Matemática Discreta/ }).click();
  const lesson = student.getByRole("listitem").filter({ hasText: LESSON.shown });
  await expect(lesson.getByText("Falta", { exact: true })).toBeVisible();
  await lesson.getByText("Pedir justificação desta falta").click();
  await lesson.getByLabel("Motivo da falta").fill("Consulta no Hospital Américo Boavida; entrego a declaração.");
  await lesson.getByRole("button", { name: "Enviar pedido" }).click();
  // The form gives way to the request and its state.
  await expect(lesson.getByText("Em análise")).toBeVisible();
  await expect(lesson.getByText("Pedir justificação desta falta")).toHaveCount(0);

  // The Secretaria accepts it; the falta becomes justified for the student.
  const secretaria = await sessionAs(browser, "Área Académica");
  await secretaria.goto("/academico/presencas/justificacoes");
  const request = secretaria.getByRole("listitem").filter({ hasText: STUDENT }).filter({ hasText: LESSON.shown });
  await request.getByLabel("Aceitar").check();
  await request.getByLabel(/Observação para o estudante/).fill("Declaração conferida");
  await request.getByRole("button", { name: "Registar decisão" }).click();
  await expect(secretaria.getByRole("status").filter({ hasText: "Justificação aceite" })).toBeVisible();
  await expect(secretaria.getByRole("listitem").filter({ hasText: STUDENT }).filter({ hasText: LESSON.shown })).toHaveCount(0);

  await student.reload();
  await expect(student.getByRole("listitem").filter({ hasText: LESSON.shown }).getByText("Falta justificada", { exact: true })).toBeVisible();
  await student.goto("/estudante/notificacoes");
  await expect(student.getByText("Falta justificada").first()).toBeVisible();

  // A later correction by the docente needs a reason, and shows in the lesson's history.
  await docente.goto("/docente/presencas");
  await docente.getByRole("link", { name: /Matemática Discreta/ }).click();
  await docente.getByRole("link", { name: new RegExp(LESSON.shown) }).click();
  await docente.getByRole("group", { name: `Presença de ${STUDENT}` }).getByRole("button", { name: "Presente", exact: true }).click();
  const save = docente.getByRole("button", { name: "Guardar correcções" });
  await expect(save).toBeDisabled();
  await docente.getByPlaceholder(/marcado por engano/).fill("Esteve presente; a declaração era de outra aula");
  await save.click();
  await expect(docente.getByText("1 presença corrigida. Fica no histórico da aula.")).toBeVisible();
  await docente.reload();
  await expect(docente.getByText("Esteve presente; a declaração era de outra aula").first()).toBeVisible();

  // The Secretaria's overview and export.
  await secretaria.goto("/academico/presencas?risco=limite");
  await expect(secretaria.getByRole("heading", { level: 1, name: "Presenças" })).toBeVisible();
  const csv = await secretaria.request.get("/academico/presencas/csv");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("Matemática Discreta");
  expect((await student.request.get("/academico/presencas/csv")).status()).toBe(403);
});
