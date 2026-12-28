import { signUp } from "./helpers.ts";
import { expect, media, test, upload } from "./setup.ts";

test("a project is taken out, and opened in another account with its media", async ({
  page,
  project,
  browser,
}) => {
  test.setTimeout(120_000);
  const film = media("walk.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2");
  await upload(page, film);
  await page.getByRole("button", { name: /^Add .*walk\.mp4 to the timeline$/ }).dblclick();
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(1);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // The timeline alone, from the export dialog.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialogButton = page
    .getByRole("dialog")
    .getByRole("button", { name: "Download", exact: true });
  await dialogButton.click();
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
  const open = async (path: string) => {
    const chooser = other.waitForEvent("filechooser");
    await other.getByRole("button", { name: "New project" }).click();
    await other.getByRole("menuitem", { name: "Open a project file" }).click();
    await (await chooser).setFiles(path);
  };
  await open(alone);
  const dialog = other.getByRole("dialog", { name: "Open a project file" });
  await expect(dialog).toContainText("Test.json");
  await expect(dialog.getByRole("alert")).toContainText(/not in your library: .*walk\.mp4/);

  const again = other.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Choose again" }).click();
  await (await again).setFiles(zip);
  await expect(other.getByLabel("Project name")).toHaveValue("Test", { timeout: 60_000 });
  await expect(other.locator("[data-clip]")).toHaveCount(1);
  await context.close();
});
