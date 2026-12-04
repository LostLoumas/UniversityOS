import { expect, type Browser, type Page } from "@playwright/test";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "../src/db/demo-accounts";

type Label = (typeof DEMO_ACCOUNTS)[number]["label"];

/** The seeded demo account with this label (its email, name and password). */
export function demo(label: Label) {
  const account = DEMO_ACCOUNTS.find((a) => a.label === label)!;
  return { ...account, password: DEMO_PASSWORD };
}

/** Sign in through the form, as a person would. */
export async function signIn(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Email institucional").fill(email);
  await page.getByLabel("Palavra-passe").fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
}

/** A separate browser session signed in as a demo account. */
export async function sessionAs(browser: Browser, label: Label) {
  const page = await (await browser.newContext()).newPage();
  const { email, password } = demo(label);
  await signIn(page, email, password);
  return page;
}

/** A browser session with nobody signed in. */
export async function anonymous(browser: Browser) {
  return (await browser.newContext()).newPage();
}
