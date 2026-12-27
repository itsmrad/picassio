import { expect, type Page, test } from "@playwright/test";
import { addTitle, newProject, renameTo, signUp } from "./helpers.ts";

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
  await page.keyboard.press("Control+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.reload();
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.keyboard.press("Control+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(before + 60);
});

test("shortcuts are listed, and stay quiet while typing", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByLabel("Project name").fill("What");
  await page.getByLabel("Project name").press("?");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByLabel("Project name").press("Escape");
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Undo");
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
  const clips = () =>
    page.evaluate(async () => {
      const id = location.pathname.split("/").pop();
      const { doc } = await (await fetch(`/api/projects/${id}`)).json();
      return doc.tracks.flatMap((t: { clips: unknown[] }) => t.clips).length;
    });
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
  await expect.poll(clips).toBe(4);
});

test("sharing explains what is missing", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText("Export the video first")).toBeVisible();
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
  for (const button of await page.getByRole("banner").getByRole("button").all()) {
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
