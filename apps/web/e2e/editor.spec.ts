import { expect, type Page, test } from "./base.ts";
import { addTitle, newProject, renameTo, savedTitles, signUp, titles } from "./helpers.ts";

const widthOf = (page: Page, panel: string) =>
  page.getByRole("region", { name: panel, exact: true }).evaluate((e) => e.clientWidth);

test("a hidden panel stays hidden after a reload, and comes back at its own size", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  const before = await widthOf(page, "Chat");
  const divider = (await page.getByRole("separator", { name: "Resize chat" }).boundingBox())!;
  await page.mouse.move(divider.x, 300);
  await page.mouse.down();
  await page.mouse.move(divider.x + 60, 300, { steps: 4 });
  await page.mouse.up();
  expect(await widthOf(page, "Chat")).toBe(before + 60);
  await page.keyboard.press("ControlOrMeta+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.reload();
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.keyboard.press("ControlOrMeta+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(before + 60);
});

test("shortcuts are listed, and stay quiet while typing", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByLabel("Project name").fill("What");
  await page.getByLabel("Project name").press("?");
  await expect(page.getByRole("dialog")).toBeHidden();
  // The next key must not land in the name, however soon it comes.
  const left = await page.getByLabel("Project name").evaluate((input) => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return document.activeElement !== input;
  });
  expect(left).toBe(true);
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Undo");
});

test("undo and redo are off when there is nothing, and say so", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await undo.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Nothing to undo");
  await addTitle(page, "Hello");
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(() => titles(page)).toEqual([]);
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect.poll(() => titles(page)).toEqual(["Hello"]);
  await expect(redo).toBeDisabled();
  // Redo does not wait for a slow history.
  await page.route("**/history*", () => {});
  await undo.click();
  await expect(redo).toBeEnabled();
});

test("a change in one window reaches the other", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Project name")).toHaveValue("Untitled project");
  await renameTo(page, "Coffee");
  await expect(other.getByLabel("Project name")).toHaveValue("Coffee");
});

test("the sample opens, and history and versions bring earlier states back", async ({ page }) => {
  await signUp(page);
  await page.getByRole("button", { name: "Open the sample" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Your first video");
  const clips = async () => (await savedTitles(page)).length;
  expect(await clips()).toBe(4);

  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("Add the sample")).toBeVisible();
  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByLabel("Version name").fill("As it was");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore As it was" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(clips).toBe(0);
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("button", { name: "Restore As it was" }).click();
  await expect(page.getByText("Undo brings back what you had.").first()).toBeVisible();
  await expect.poll(clips).toBe(4);
  await page.getByRole("button", { name: "Restore As it was" }).click();
  await expect(page.getByText("Nothing changed.").first()).toBeVisible();
});

test("a version name typed while another one is being saved stays", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("tab", { name: "Versions" }).click();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/versions", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const name = page.getByLabel("Version name");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await name.fill("First");
  await save.click();
  await name.fill("Second");
  answer();
  await expect(page.getByRole("button", { name: "Restore First" })).toBeVisible();
  await expect(name).toHaveValue("Second");
  await save.click();
  await expect(page.getByRole("button", { name: "Restore Second" })).toBeVisible();
  await expect(name).toHaveValue("");
});

test("on a phone the offline warning can be read, and buttons fit a finger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page);
  await newProject(page);
  await page.route("**/api/**", (route) => route.abort());
  await addTitle(page, "Kept");
  const text = page.getByText("Not saved. No connection, keep this tab open.");
  await expect(text).toBeVisible();
  expect(await text.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  const buttons = page.locator("header").first().getByRole("button");
  await expect(buttons).toHaveCount(6);
  for (const button of await buttons.all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("a light page is light from the first paint", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("picassio.theme", "light"));
  // Without the app's own code, only the page itself can set the theme.
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("settings open from the editor and from the start page", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "View options" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("link", { name: "Picassio" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
});

test("an undo that is refused says how to skip it, and the next one does", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await addTitle(page, "One");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // Only an agent's turn can get in the way like this, so the first answer is made up.
  const message = 'Later edits are in the way of undoing "Add title".';
  await page.route("**/undo", (route) =>
    route.fulfill({ status: 409, json: { error: { code: "undo_blocked", message } } }),
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText(`${message} Undo again to skip it.`).first()).toBeVisible();
  await page.unroute("**/undo");
  const again = page.waitForRequest("**/undo");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await again).postDataJSON()).toMatchObject({ skip: true });
  await expect.poll(() => savedTitles(page)).toEqual([]);
});

test("an edit made elsewhere shows up, also after the event stream was cut", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Project name")).toBeVisible();
  // The first stream answers like a proxy whose server is away, then the page connects again.
  let refused = 0;
  await page.route("**/api/events?*", (route) =>
    refused++ ? route.continue() : route.fulfill({ status: 502 }),
  );
  await page.reload();
  await expect.poll(() => refused).toBe(1);
  await addTitle(other, "Elsewhere");
  await expect.poll(() => titles(page), { timeout: 10_000 }).toEqual(["Elsewhere"]);
  await other.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => titles(page)).toEqual([]);
});
