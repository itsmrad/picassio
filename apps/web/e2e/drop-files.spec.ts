import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { expect, media, test } from "./setup.ts";

/** Drags files from the computer over a point on a row, and lets go of them there. */
async function dropFiles(page: Page, row: string, x: number, files: [string, Buffer][]) {
  const lane = page.getByRole("row", { name: row }).locator("[data-part=lane]");
  const box = (await lane.boundingBox())!;
  const dataTransfer = await page.evaluateHandle(
    (all) => {
      const transfer = new DataTransfer();
      for (const [name, data] of all) {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        transfer.items.add(new File([bytes], name));
      }
      return transfer;
    },
    files.map(([name, data]) => [name, data.toString("base64")] as const),
  );
  const at = { clientX: box.x + x, clientY: box.y + box.height / 2, dataTransfer };
  await lane.dispatchEvent("dragover", at);
  await expect(page.getByTestId("snap-line")).toBeVisible();
  await lane.dispatchEvent("drop", at);
  await expect(page.getByTestId("snap-line")).toBeHidden();
}
const file = (path: string): [string, Buffer] => [basename(path), readFileSync(path)];

test("files dropped on the timeline upload and land there, in their order", async ({
  page,
  project,
}) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const long = media("long.mp4", "testsrc2=s=1280x720:r=30:d=6", "sine=440:d=6");
  const short = media("short.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2");
  const song = media("under.wav", "sine=220:d=14");
  // The first one is the slowest, and still comes first.
  let held = true;
  await page.route("**/upload?offset=*", async (route) => {
    while (held) await new Promise((resolve) => setTimeout(resolve, 50));
    await route.continue();
  });
  await dropFiles(page, "Main", 200, [
    file(long),
    file(short),
    file(song),
    ["notes.txt", Buffer.from("no media")],
  ]);
  await expect(page.getByTestId("arriving")).toHaveCount(3);
  await expect(page.getByTestId("arriving").first()).toContainText(basename(long));
  await expect(page.getByText(/^Drag media here/)).toHaveCount(0);
  await expect(page.getByText(/We can't read notes.txt/).first()).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/arriving.png` });
  held = false;

  const clips = async (role: string) =>
    (await project.doc()).tracks
      .find((t) => t.role === role)!
      .clips.map((c) => [c.name, c.startMs, c.durationMs]);
  await expect
    .poll(() => clips("main"), { timeout: 25_000 })
    .toEqual([
      [basename(long), 0, 6000],
      [basename(short), 6000, 2000],
    ]);
  await expect.poll(async () => (await clips("music")).length, { timeout: 15_000 }).toBe(1);
  const [[, startMs, durationMs]] = (await clips("music")) as [[string, number, number]];
  expect(startMs + durationMs, "music ends with the pictures").toBe(8000);
  await expect(page.getByTestId("arriving")).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/landed.png` });

  // Files are uploaded once, although the library also takes files dropped on the page.
  const assets = await (await page.request.get(`/api/assets?projectId=${project.id}`)).json();
  expect(assets).toHaveLength(3);
});

test("a dropped file that cannot be used says so and leaves nothing behind", async ({
  page,
  project,
}) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  await dropFiles(page, "Main", 200, [["broken.mp4", Buffer.from("not a video")]]);
  await expect(page.getByText(/^broken.mp4 was not added/).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("arriving")).toHaveCount(0);
  expect((await project.doc()).tracks.flatMap((t) => t.clips)).toEqual([]);
});
