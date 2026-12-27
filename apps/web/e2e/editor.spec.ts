import { expect, type Page, test } from "@playwright/test";
import { newProject, renameTo, signUp } from "./helpers.ts";

const widthOf = (page: Page, panel: string) =>
  page.getByRole("region", { name: panel, exact: true }).evaluate((e) => e.clientWidth);

test("panels are resized, hidden, and remembered", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const before = await widthOf(page, "Chat");
  const divider = (await page.getByRole("separator").first().boundingBox())!;
  await page.mouse.move(divider.x, 300);
  await page.mouse.down();
  await page.mouse.move(divider.x + 60, 300, { steps: 4 });
  await page.mouse.up();
  expect(await widthOf(page, "Chat")).toBe(before + 60);
  await page.reload();
  await expect.poll(() => widthOf(page, "Chat")).toBe(before + 60);
  await page.keyboard.press("Control+j");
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
