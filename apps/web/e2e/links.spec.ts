import { check } from "./readable.ts";
import { expect, test } from "./setup.ts";

const LINK = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
/** The script that stands in for the download program knows this one as private. */
const PRIVATE = "https://www.instagram.com/reel/private1234/";

test("a link becomes a video in the library, or says why not", async ({ page, project: _ }) => {
  await page.getByRole("tab", { name: "Library" }).click();
  await check(page);
  await page.getByRole("button", { name: "Paste a link" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Get a video from a link" });
  const field = dialog.getByLabel("Paste a link");
  await expect(field).toBeFocused();
  await check(page);
  await field.fill("https://example.com/talk");
  await field.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("only from YouTube and Instagram");

  await field.fill(LINK);
  await dialog.getByRole("button", { name: "Get video" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Getting the video, \d+%$/)).toBeVisible();
  await check(page);
  await expect(
    page.getByRole("button", { name: "Add Talk from a link to the timeline" }),
  ).toBeVisible({ timeout: 25_000 });

  await page.getByRole("button", { name: "Paste a link" }).first().click();
  await field.fill(PRIVATE);
  await field.press("Enter");
  await expect(page.getByText("This video is private. Ask its owner for the file")).toBeVisible();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("This video is private.")).toBeHidden();
});

test("a link pasted into the editor is fetched, and one being fetched can be stopped", async ({
  page,
  project: _,
}) => {
  await page.getByRole("tab", { name: "Library" }).click();
  // Takes the link to the clipboard the way a person does, which every browser allows.
  const search = page.getByLabel("Search media");
  await search.fill(LINK);
  await search.press("ControlOrMeta+a");
  await search.press("ControlOrMeta+x");
  await page.getByRole("tab", { name: "Library" }).focus();
  // Stopping works also before the page has heard of the job.
  await page.route("**/api/assets/*/jobs?*", () => {});
  const answer = page.waitForResponse("**/api/assets/from-link");
  await page.keyboard.press("ControlOrMeta+v");
  const { job } = await (await answer).json();
  await expect(
    page.getByText("Getting the video. It arrives in the Library.").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop getting YouTube video" }).click();
  await expect(page.getByText(/^Getting the video, /)).toBeHidden();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await expect
    .poll(async () => (await (await page.request.get(`/api/jobs/${job.id}`)).json()).status)
    .toBe("cancelled");
});
