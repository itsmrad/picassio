import { expect, test } from "./base.ts";
import { addTitle, newProject, PASSWORD, renameTo, signUp } from "./helpers.ts";

test("an account: short password, sign up, sign out, wrong password, sign in", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toHaveText("Use at least 10 characters.");

  const email = await signUp(page);
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is wrong.");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("a project: create, rename in the editor, reload, rename in the list", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.reload();
  await expect(page.getByLabel("Project name")).toHaveValue("Coffee");
  await page.getByRole("button", { name: "All projects" }).click();
  await page.getByRole("button", { name: "Options for Coffee" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Project name").fill("Pour-over");
  await page.getByLabel("Project name").press("Enter");
  await expect(page.getByRole("link", { name: "Pour-over" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Pour-over" })).toBeVisible();
});

test("a project: delete, undo, delete again, restore from the bin", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.getByRole("button", { name: "All projects" }).click();
  const link = page.getByRole("link", { name: "Coffee" });
  const remove = async () => {
    await page.getByRole("button", { name: "Options for Coffee" }).click();
    await page.getByRole("menuitem", { name: "Move to bin" }).click();
    const dialog = page.getByRole("dialog", { name: 'Move "Coffee" to the bin?' });
    await dialog.getByRole("button", { name: "Move to bin" }).click();
    await expect(link).toBeHidden();
  };
  await remove();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(link).toBeVisible();
  await remove();
  await page.getByRole("link", { name: "Bin" }).click();
  await page.getByRole("button", { name: "Restore Coffee" }).click();
  await expect(page.getByText("The bin is empty")).toBeVisible();
  await page.getByRole("link", { name: "All projects" }).click();
  await expect(link).toBeVisible();
});

test("a link to a project works after signing in", async ({ page }) => {
  const email = await signUp(page);
  await newProject(page);
  const address = page.url();
  await page.context().clearCookies();
  await page.goto(address);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
});

test("someone else's project looks like one that does not exist", async ({ page, browser }) => {
  await signUp(page);
  await newProject(page);
  const stranger = await (await browser.newContext()).newPage();
  await signUp(stranger);
  await stranger.goto(page.url());
  await expect(stranger.getByText("This project does not exist")).toBeVisible();
});

test("the list says when a change did not work, and takes it back", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.getByRole("button", { name: "All projects" }).click();
  const link = page.getByRole("link", { name: "Coffee" });
  await expect(link).toBeVisible();
  await page.route("**/api/**", (route) => route.abort());
  const failed = page.getByText("Can't reach the server.").first();
  const options = page.getByRole("button", { name: "Options for Coffee" });

  await options.click();
  await page.getByRole("menuitem", { name: "Move to bin" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Move to bin" }).click();
  await expect(failed).toBeVisible();
  await expect(link).toBeVisible();
  await expect(page.getByText("is in the bin.")).toHaveCount(0);

  await options.click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Project name").fill("Tea");
  await page.getByLabel("Project name").press("Enter");
  await expect(page.getByRole("link", { name: "Tea" })).toHaveCount(0);
  await expect(link).toBeVisible();

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are still signed in.").first()).toBeVisible();
});

test("the keyboard focus stays useful after renaming, deleting, and restoring", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.getByRole("button", { name: "All projects" }).click();
  const { keyboard } = page;
  const pick = async (project: string, item: string) => {
    await page.getByRole("button", { name: `Options for ${project}` }).press("Enter");
    await page.getByRole("menuitem", { name: item }).press("Enter");
  };
  await pick("Coffee", "Rename");
  await expect(page.getByLabel("Project name")).toBeFocused();
  await keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Options for Coffee" })).toBeFocused();
  await pick("Coffee", "Rename");
  await page.getByLabel("Project name").fill("Tea");
  await keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Options for Tea" })).toBeFocused();

  await pick("Tea", "Move to bin");
  await page.getByRole("dialog").getByRole("button", { name: "Move to bin" }).press("Enter");
  await expect(page.getByRole("link", { name: "Tea" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeFocused();
  await page.getByRole("link", { name: "Bin" }).click();
  await page.getByRole("button", { name: "Restore Tea" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Bin", exact: true })).toBeFocused();
});

test("the list shows an edit that was still being saved when the editor closed", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  await page.route("**/commits", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await addTitle(page, "Late");
  await page.getByRole("button", { name: "All projects" }).click();
  await expect(page.getByText(/^0:01, /)).toBeVisible();
});
