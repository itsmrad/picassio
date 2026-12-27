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
  const wide = media("beach.mp4", "testsrc2=s=1280x720:d=1");
  await (await chooser).setFiles([tone, wide]);

  await expect(page.getByLabel("Project name")).toHaveValue(/tone$/);
  await expect(page.getByRole("button", { name: /^Add .*beach.mp4 to the timeline/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: /^Add .*tone.wav to the timeline/ })).toBeVisible();
  const id = page.url().split("/").pop();
  const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
  expect(doc.canvas).toMatchObject({ width: 1920, height: 1080 });

  // On the timeline, it becomes the project's picture in the list.
  await page.getByRole("button", { name: /^Add .*beach.mp4 to the timeline/ }).dblclick();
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
