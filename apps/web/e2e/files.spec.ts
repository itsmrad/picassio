import type { Page } from "@playwright/test";
import { signUp } from "./helpers.ts";
import { expect, media, test } from "./setup.ts";

/** Drags made-up files over the page. Browsers do not let a test drag from outside. */
const drag = (page: Page, event: string, files: [name: string, text: string][]) =>
  page.evaluate(
    ([type, list]) => {
      const dataTransfer = new DataTransfer();
      for (const [name, text] of list) dataTransfer.items.add(new File([text], name));
      const options = { dataTransfer, bubbles: true, cancelable: true };
      document.body.dispatchEvent(new DragEvent(type, options));
    },
    [event, files] as const,
  );

test("files become a project in the shape of the first picture", async ({ page }) => {
  await signUp(page);
  await page.getByRole("button", { name: "New project" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "From my files" }).click();
  const tone = media("tone.wav", "sine=440:d=1");
  const wide = media("harbour.mp4", "testsrc2=s=1280x720:d=1");
  await (await chooser).setFiles([tone, wide]);

  await expect(page.getByLabel("Project name")).toHaveValue(/harbour$/);
  await expect(
    page.getByRole("button", { name: /^Add .*harbour.mp4 to the timeline/ }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: /^Add .*tone.wav to the timeline/ })).toBeVisible();

  // It gives the empty project its shape. That can be undone, and holds again for the first clip.
  const project = `/api/projects/${page.url().split("/").pop()}`;
  const shape = async () => {
    const { canvas } = (await (await page.request.get(project)).json()).doc;
    return [canvas.width, canvas.height];
  };
  await expect.poll(shape).toEqual([1920, 1080]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(shape).toEqual([1080, 1920]);

  // On the timeline, it is also the picture in the list.
  await page.getByRole("button", { name: /^Add .*harbour.mp4 to the timeline/ }).dblclick();
  await expect.poll(shape).toEqual([1920, 1080]);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "All projects" }).click();
  const picture = page.locator("li img");
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
});

test("dropping files starts a project, unless none of them can be used", async ({ page }) => {
  await signUp(page);
  await drag(page, "dragover", [["a.txt", "words"]]);
  await expect(page.getByText("Drop to start a project")).toBeVisible();
  await drag(page, "drop", [["a.txt", "words"]]);
  await expect(page.getByText("Drop to start a project")).toBeHidden();
  await expect(page.getByText("We can't read this.").first()).toBeVisible();
  expect(await (await page.request.get("/api/projects")).json()).toEqual([]);

  await drag(page, "drop", [
    ["a.txt", "words"],
    ["Holiday.mp3", "not really music"],
  ]);
  await expect(page.getByLabel("Project name")).toHaveValue("Holiday");
  await expect(page.getByText("We can't read a.txt.").first()).toBeVisible();
});

test("a dropped project file is opened, not used as media", async ({ page }) => {
  await signUp(page);
  await drag(page, "drop", [["Holiday.json", "not a project"]]);
  const dialog = page.getByRole("dialog", { name: "Open a project file" });
  await expect(dialog.getByRole("alert")).toContainText("We can't read Holiday.json.");
  expect(await (await page.request.get("/api/projects")).json()).toEqual([]);
});

test("files that are still on their way do not take someone back from another page", async ({
  page,
}) => {
  await signUp(page);
  let go = () => {};
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  await page.route("**/api/assets", async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest("**/api/assets");
  await drag(page, "drop", [["Holiday.mp3", "not really music"]]);
  await asked;
  await page.getByRole("link", { name: "Bin" }).click();
  await expect(page.getByRole("heading", { name: "Bin", level: 1 })).toBeVisible();
  const answered = page.waitForResponse("**/api/assets");
  go();
  await answered;
  await page.getByRole("link", { name: "Picassio" }).click();
  await expect(page.getByRole("link", { name: "Holiday" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
