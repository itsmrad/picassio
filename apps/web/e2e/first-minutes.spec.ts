import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { newProject } from "./helpers.ts";
import { expect, media, test, upload } from "./setup.ts";

/** What a new person does first: words, a video, and music. */

const docOf = async (page: Page) => {
  const id = page.url().split("/").pop();
  return (await (await page.request.get(`/api/projects/${id}`)).json()).doc;
};
const card = (page: Page, path: string) =>
  page.getByRole("button", { name: `Add ${basename(path)} to the timeline` });

test("text is added at the playhead, ready to type over", async ({ page, project }) => {
  const texts = async () =>
    (await project.doc()).tracks.flatMap((t) =>
      t.clips.flatMap((c) =>
        c.type === "text" ? [[t.name, c.text, c.startMs, c.durationMs]] : [],
      ),
    );
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  await page.keyboard.press("t");
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.type("Hello there");
  await field.blur();
  await expect.poll(texts).toEqual([["Overlay", "Hello there", 0, 3000]]);

  // Also with the side panel hidden, and beside the first one when that is in the way.
  await page.keyboard.press("ControlOrMeta+i");
  await expect(field).not.toBeInViewport();
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await expect(field).toBeInViewport();
  await expect(field).toBeFocused();
  await page.keyboard.type("Second");
  await field.blur();
  await expect
    .poll(async () => (await texts()).map(([, text]) => text))
    .toEqual(["Hello there", "Second"]);
  const [first, second] = (await project.doc()).tracks.filter((t) => t.role === "overlay");
  expect([first!.clips.length, second!.clips.length]).toEqual([1, 1]);
});

test("the first video gives a new project its shape before it is added, a step of its own to undo", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await page.goto("/");
  await newProject(page, "Match my first video");
  const shape = async () => {
    const { canvas, tracks } = await docOf(page);
    return [canvas.width, canvas.height, tracks[0].clips.length];
  };
  expect(await shape()).toEqual([1080, 1920, 0]);
  const video = media("wide.mp4", "testsrc2=s=1280x720:r=30:d=8", "sine=440:d=8");
  const missing: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 404) missing.push(r.url());
  });
  await upload(page, video);
  await expect(page.getByText("Project set to 16:9 to match your video.").first()).toBeVisible();
  await expect.poll(shape).toEqual([1920, 1080, 0]);
  // The chat knows of a file that is not on the timeline yet.
  await expect(page.getByRole("button", { name: "Make a first cut from my files" })).toBeVisible();
  await card(page, video).dblclick();
  await expect.poll(shape).toEqual([1920, 1080, 1]);
  await expect(page.locator("[data-clip] canvas").first()).toBeVisible({ timeout: 20_000 });
  expect(missing, "previews are asked for once they exist").toEqual([]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(shape).toEqual([1920, 1080, 0]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(shape).toEqual([1080, 1920, 0]);
  await card(page, video).dragTo(page.getByRole("grid", { name: "Tracks" }));
  await expect.poll(shape).toEqual([1920, 1080, 1]);
});

test("a shape the person chose stays", async ({ page, project }) => {
  const video = media("wide.mp4", "testsrc2=s=1280x720:r=30:d=8", "sine=440:d=8");
  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: "Vertical 9:16" }).click();
  await upload(page, video);
  await card(page, video).dblclick();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  expect((await project.doc()).canvas).toMatchObject({ width: 1080, height: 1920 });
});

test("music ends with the video, and can be made longer by hand", async ({ page, project }) => {
  const video = media("clip.mp4", "testsrc2=s=320x180:r=30:d=4", "sine=440:d=4");
  const song = media("song.wav", "sine=220:d=14");
  await upload(page, video, song);
  await card(page, video).dblclick();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  await page.keyboard.press("End");
  await card(page, song).dblclick();
  const music = async () =>
    (await project.doc()).tracks
      .find((t) => t.role === "music")!
      .clips.map((c) => [c.startMs, c.durationMs]);
  await expect.poll(music).toEqual([[0, 4000]]);
  await expect(
    page.getByText(/^Music starts at 0:00 and ends with your video/).first(),
  ).toBeVisible();

  const id = (await project.doc()).tracks.find((t) => t.role === "music")!.clips[0]!.id;
  const box = (await page.locator(`[data-clip="${id}"]`).boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 1.02, box.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await music())[0]![1]).toBeGreaterThan(4000);
});
