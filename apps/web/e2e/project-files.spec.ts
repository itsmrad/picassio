import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { signUp } from "./helpers.ts";
import { expect, media, test, upload } from "./setup.ts";

async function open(page: Page, ...files: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: "Open a project file" }).click();
  await (await chooser).setFiles(files);
}
function json(name: string, content: object): string {
  const path = test.info().outputPath(name);
  writeFileSync(path, JSON.stringify(content));
  return path;
}

test("a project is taken out, and opened in another account with its media", async ({
  page,
  project,
  browser,
}) => {
  test.setTimeout(120_000);
  const film = media("walk.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2");
  const voice = media("voice.opus", "sine=300:d=1");
  await upload(page, film, voice);
  for (const name of [/^Add .*walk\.mp4 to the timeline$/, /^Add .*voice\.opus to the timeline$/])
    await page.getByRole("button", { name }).dblclick({ timeout: 20_000 });
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(2);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // The timeline alone, from the export dialog.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Download project" }).click();
  const timeline = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "OpenTimelineIO (.otio)" }).click();
  expect((await timeline).suggestedFilename()).toBe("Test.otio");
  await page.keyboard.press("Escape");

  // The rest from the list of projects.
  await page.goto("/");
  const take = async (item: string) => {
    await page.getByRole("button", { name: "Options for Test" }).click();
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: item }).click(),
    ]);
    const path = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(path);
    return path;
  };
  const alone = await take("Download project file");
  const zip = await take("Download with media (zip)");
  expect([alone, zip].map((path) => path.split("/").pop())).toEqual(["Test.json", "Test.zip"]);

  const context = await browser.newContext();
  const other = await context.newPage();
  await signUp(other);
  await open(other, alone);
  const dialog = other.getByRole("dialog", { name: "Open a project file" });
  await expect(dialog).toContainText("Test.json");
  await expect(dialog.getByRole("alert")).toContainText(/not in your library: .*walk\.mp4/);

  const again = other.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Choose again" }).click();
  await (await again).setFiles(zip);
  await expect(other.getByLabel("Project name")).toHaveValue("Test", { timeout: 60_000 });
  await expect(other.locator("[data-clip]")).toHaveCount(2);
  await context.close();
});

test("media with the right name but other content is named, and does not stay", async ({
  page,
  project,
}) => {
  test.setTimeout(60_000);
  const film = media("walk.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2");
  await upload(page, film);
  await page
    .getByRole("button", { name: /^Add .*walk\.mp4 to the timeline$/ })
    .dblclick({ timeout: 20_000 });
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(1);
  const file = await (
    await page.request.get(`/api/projects/${project.id}/package/project.json`)
  ).json();
  const [listed] = Object.values<{ sha256: string; sizeBytes: number }>(file.media);
  const library = async () => (await (await page.request.get("/api/assets")).json()).length;
  const before = await library();
  expect(before).toBeGreaterThan(0);

  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Open a project file" });
  const refused = async () => {
    await expect(dialog.getByRole("alert")).toHaveText(
      /walk\.mp4 is not the same file as in the project\.$/,
      { timeout: 30_000 },
    );
    await expect.poll(library).toBe(before);
    await dialog.getByRole("button", { name: "Cancel" }).click();
  };
  listed!.sha256 = "0".repeat(64);
  await open(page, json("Test.json", file), film);
  await refused();
  // Another length shows before anything is sent.
  listed!.sizeBytes++;
  await open(page, json("Test.json", file), film);
  await refused();
});

test("a project that was cancelled while it was made goes to the bin", async ({
  page,
  project,
}) => {
  const file = await (
    await page.request.get(`/api/projects/${project.id}/package/project.json`)
  ).json();
  await page.goto("/");
  let made = () => {};
  const cancelled = new Promise<void>((resolve) => {
    made = resolve;
  });
  let asked = () => {};
  const making = new Promise<void>((resolve) => {
    asked = resolve;
  });
  await page.route("**/api/projects/import", async (route) => {
    const response = await route.fetch();
    asked();
    await cancelled;
    await route.fulfill({ response });
  });
  await open(page, json("Test.json", { ...file, name: "Unwanted" }));
  await making;
  await page.getByRole("button", { name: "Cancel" }).click();
  const gone = page.waitForResponse((r) => r.request().method() === "DELETE");
  made();
  expect((await gone).ok()).toBe(true);
  const names = (await (await page.request.get("/api/projects")).json()).map(
    (p: { name: string }) => p.name,
  );
  expect(names).toEqual(["Test"]);
});

test("another kind of file is named, and the dialog fits on a phone", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await upload(page, media("walk.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2"));
  await page.locator("input[type=file]").first().setInputFiles(json("Trip.json", {}));
  await expect(page.getByText(/^To open Trip\.json, go to all projects/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await open(page, json(`${"long".repeat(40)}.json`, { name: "other", version: "1.0.0" }));
  const dialog = page.getByRole("dialog", { name: "Open a project file" });
  await expect(dialog.getByRole("alert")).toContainText("is not a Picassio project");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
  const overflow = await dialog.evaluate((d) =>
    [d, ...d.querySelectorAll("*")].some((e) => e.scrollWidth > d.clientWidth),
  );
  expect(overflow).toBe(false);
});
