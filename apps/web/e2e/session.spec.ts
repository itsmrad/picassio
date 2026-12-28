import { expect, type Page, test } from "./base.ts";
import { addTitle, landing, newProject, PASSWORD, savedTitles, signUp } from "./helpers.ts";

const cutOff = (page: Page) => page.route("**/api/**", (route) => route.abort());
const reconnect = (page: Page) => page.unroute("**/api/**");
/** Coming back to the tab makes the page ask whether the session is still good. */
const returnToTab = async (page: Page) => {
  const asked = page.waitForEvent("requestfinished", isSession).catch(() => null);
  const failed = page.waitForEvent("requestfailed", isSession).catch(() => null);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await Promise.race([asked, failed]);
};
const isSession = (request: { url(): string }) => request.url().includes("get-session");
const warning = "Your last changes are not saved yet";

test("edits made without a connection survive a return to the tab, and are saved", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  await cutOff(page);
  await addTitle(page, "Kept");
  await expect(page.getByText("Not saved. No connection")).toBeVisible();
  await returnToTab(page);
  await expect(page.getByLabel("Project name")).toBeVisible();
  await expect(page.getByText("Can't reach the server", { exact: true })).toBeHidden();
  await reconnect(page);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await savedTitles(page)).toEqual(["Kept"]);
});

test("an edit whose answer is lost on the way is sent again, and saved once", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const sent: string[] = [];
  await page.route("**/commits", async (route) => {
    sent.push(route.request().postDataJSON().commitId);
    if (sent.length > 1) return route.continue();
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort();
  });
  await addTitle(page, "Kept");
  await expect(page.getByText("Not saved. No connection")).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(sent).toEqual([expect.stringMatching(/./), sent[0]]);
  expect(await savedTitles(page)).toEqual(["Kept"]);
  const id = page.url().split("/").pop();
  const { revision } = await (await page.request.get(`/api/projects/${id}`)).json();
  expect(revision).toBe(1);
});

test("the browser's Back button warns before it drops edits", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await cutOff(page);
  await addTitle(page, "Kept");
  await expect(page.getByText("Not saved. No connection")).toBeVisible();
  const url = page.url();
  await page.evaluate(() => history.back());
  await expect(page.getByText(warning).first()).toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Project name")).toBeVisible();
  await page.getByRole("button", { name: "Leave" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("a session that ends asks to sign in again, and keeps the edits", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.context().clearCookies();
  await addTitle(page, "Kept");
  const dialog = page.getByRole("dialog", { name: "Sign in again" });
  await expect(dialog.getByLabel("Email")).not.toBeEditable();
  // Long enough for the next try to be seconds away, which signing in must not wait for.
  await page.waitForTimeout(3500);
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Sign in" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 1500 });
  expect(await savedTitles(page)).toEqual(["Kept"]);
});

test("another account in another tab does not take the edits away", async ({
  page,
  browserName,
}) => {
  // The server looks at who is signed in only every 15 seconds.
  test.slow();
  const email = await signUp(page);
  await newProject(page);
  // Ended on the server too, so that its live updates are refused under the other account.
  const headers = { origin: new URL(page.url()).origin };
  const isLive = (request: { url(): string }) => request.url().includes("/api/events?project");
  // WebKit tells the test of a refused live connection only that the request failed.
  const refused =
    browserName === "webkit"
      ? page.waitForEvent("requestfailed", isLive)
      : page.waitForResponse((response) => isLive(response) && response.status() === 404);
  await page.request.post("/api/auth/sign-out", { headers, data: {} });
  const other = `e2e-${crypto.randomUUID()}@example.com`;
  const joined = await page.request.post("/api/auth/sign-up/email", {
    data: { email: other, password: PASSWORD, name: "Other" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(joined.ok()).toBe(true);
  let saves = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/commits")) saves++;
  });
  await addTitle(page, "Kept");
  const dialog = page.getByRole("dialog", { name: "Sign in again" });
  await expect(dialog.getByLabel("Email")).toHaveValue(email);
  // Each try waits longer than the one before: after 0, 0.5, 1.5, and 3.5 seconds.
  await page.waitForTimeout(3000);
  expect(saves).toBeLessThanOrEqual(5);
  const askedAgain = await page.request.get((await refused).url());
  expect(askedAgain.status(), "the server refuses the other account").toBe(404);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Sign in" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await savedTitles(page)).toEqual(["Kept"]);
});

test("an edit refused under another account is kept when its owner is back by then", async ({
  page,
}) => {
  const email = await signUp(page);
  await newProject(page);
  const headers = { origin: new URL(page.url()).origin };
  await page.context().clearCookies();
  const other = { email: `e2e-${crypto.randomUUID()}@example.com`, password: PASSWORD, name: "O" };
  await page.request.post("/api/auth/sign-up/email", { data: other, headers });
  let refused = 0;
  await page.route("**/commits", async (route) => {
    const response = await route.fetch();
    // The owner signs in after the server has refused the edit, and before the page knows.
    if (response.status() === 404 && !refused++) {
      const data = { email, password: PASSWORD };
      await page.request.post("/api/auth/sign-in/email", { data, headers });
    }
    await route.fulfill({ response });
  });
  await addTitle(page, "Kept");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(refused).toBe(1);
  expect(await savedTitles(page)).toEqual(["Kept"]);
});

test("someone else can sign in after discarding the edits", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.context().clearCookies();
  await addTitle(page, "Dropped");
  await page.getByRole("button", { name: "Discard changes and use another account" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Picassio" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeEditable();
});

test("the next account in the same tab does not see the last one's projects", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "All projects" }).click();
  await expect(page.getByRole("link", { name: "Untitled project" })).toBeVisible();
  await page.context().clearCookies();
  await returnToTab(page);
  await landing(page).getByRole("link", { name: "Sign in" }).first().click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.route("**/api/projects", (route) => route.abort());
  await page.getByLabel("Email").fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Your projects did not load")).toBeVisible();
  await expect(page.getByText("Untitled project")).toBeHidden();
  await page.unroute("**/api/projects");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Make your first video")).toBeVisible();
});

test("signing in says what went wrong, and keeps what was typed", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password").fill("x".repeat(129));
  await returnToTab(page);
  await expect(page.getByLabel("Email")).toHaveValue("someone@example.com");
  const button = page.getByRole("button", { name: "Sign in" });
  await button.click();
  await expect(page.getByText("Use at most 128 characters.")).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.route("**/sign-in/email", (route) => route.abort());
  await button.click();
  await expect(page.getByText("Can't reach the server. Check your connection")).toBeVisible();
  await expect(button).toBeEnabled();
});

test("a new project is in the list after the browser's Back button", async ({ page }) => {
  await signUp(page);
  await expect(page.getByText("Make your first video")).toBeVisible();
  await newProject(page);
  await page.goBack();
  await expect(page.getByRole("link", { name: "Untitled project" })).toBeVisible();
});

test("an editor that did not load opens on the second try", async ({ page }) => {
  await page.route("**/assets/editor-*.js", (route) => route.abort());
  await signUp(page);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: "Vertical, 9:16" }).click();
  await expect(page.getByText("This part did not load")).toBeVisible();
  await page.unroute("**/assets/editor-*.js");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
});
