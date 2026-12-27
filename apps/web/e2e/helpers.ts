import { expect, type Page } from "@playwright/test";

export const PASSWORD = "correct horse battery";

/** Creates an account through the page and ends on the list of projects. */
export async function signUp(page: Page): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  return email;
}

/** Makes a project and ends in the editor. */
export async function newProject(page: Page, format = "Vertical, 9:16") {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: format }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
}

export async function renameTo(page: Page, name: string) {
  await page.getByLabel("Project name").fill(name);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await page.getByLabel("Project name").press("Enter");
  await saved;
}
