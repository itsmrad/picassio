import { basename } from "node:path";
import type { ClipOf, OpInput } from "@picassio/core";
import type { Locator } from "@playwright/test";
import { expect, media, test, upload } from "./setup.ts";

test("a very short clip shows its own picture, not what was cut away after it", async ({
  page,
  project,
}) => {
  const part = (color: string, seconds: number) => `color=${color}:s=320x180:r=30:d=${seconds}`;
  const video = media("colors.mp4", `${part("red", 3.2)}[a];${part("blue", 2.8)}[b];[a][b]concat`);
  await upload(page, video);
  await page.getByRole("button", { name: `Add ${basename(video)} to the timeline` }).dblclick();
  const clips = async () => (await project.doc()).tracks[0]!.clips as ClipOf<"video">[];
  await expect.poll(async () => (await clips()).length).toBe(1);
  const [{ id, assetId }] = (await clips()) as [ClipOf<"video">];
  await project.edit(
    { type: "clip.remove", clipIds: [id] },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "video", id: "short", assetId, startMs: 0, durationMs: 300, inMs: 2900 },
    },
  );
  await page.reload();
  const middle = () =>
    page.locator("[data-clip=short] canvas").evaluate((canvas: HTMLCanvasElement) => {
      const at = canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1);
      const [red, , blue] = at.data as unknown as [number, number, number];
      return red > 150 && blue < 100 ? "red" : blue > 150 && red < 100 ? "blue" : "nothing yet";
    });
  await expect.poll(middle, { timeout: 20_000 }).not.toBe("nothing yet");
  expect(await middle()).toBe("red");
});

/** What a canvas shows. One that was never drawn, or has no size, has no colors. */
const drawn = (canvas: Locator) =>
  canvas.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const data = width && height && canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    const colors = data ? new Set(new Uint32Array(data.buffer)).size : 0;
    return { colors, url: canvas.toDataURL() };
  });

test("each graphic on the timeline shows a small picture of itself", async ({ page, project }) => {
  const graphic = (id: string, startMs: number, text: string): OpInput => ({
    type: "clip.add",
    trackId: "trk_overlay",
    clip: {
      type: "graphic",
      id,
      startMs,
      durationMs: 3000,
      graphic: { template: "title", theme: "signal", seed: 1, content: { title: text } },
    },
  });
  await project.edit(graphic("one", 0, "Tea"), graphic("two", 3000, "A much longer title"));
  const picture = (id: string) => drawn(page.locator(`[data-clip=${id}] canvas`));
  await expect.poll(async () => (await picture("one")).colors).toBeGreaterThan(5);
  await expect.poll(async () => (await picture("two")).colors).toBeGreaterThan(5);
  expect((await picture("one")).url).not.toBe((await picture("two")).url);
});

test("a graphic whose picture does not load leaves the timeline as it is", async ({
  page,
  project,
}) => {
  let refused = 0;
  await page.route("**/assets/clip-graphic-*.js", (route) => {
    refused++;
    return route.abort();
  });
  await page.reload();
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add List" }).click();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  // The clip is there while its picture loads, so give the failure time to arrive.
  await page.waitForTimeout(500);
  expect(refused).toBeGreaterThan(0);
  await expect(page.locator("[data-clip]")).toBeVisible();
  await expect(page.locator("[data-clip] canvas")).toHaveCount(0);
  await expect(page.getByText("This part did not load")).toBeHidden();
});

test("on a phone, a graphic added from another tab has its picture on the timeline", async ({
  page,
  project,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Timeline" }).click();
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add List" }).click();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  // It is drawn while the timeline is out of sight.
  const canvas = page.locator("[data-clip] canvas");
  await expect(canvas).toHaveCount(1);
  await page.waitForTimeout(500);
  await page.getByRole("tab", { name: "Timeline" }).click();
  await expect.poll(async () => (await drawn(canvas)).colors).toBeGreaterThan(5);
});
