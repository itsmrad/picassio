import { mkdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { ProjectDoc } from "@picassio/core";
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

/** Uploads wait until the returned function is called. */
async function holdUploads(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/upload?offset=*", async (route) => {
    await released;
    await route.continue();
  });
  return release;
}
const picture = () => media("still.png", "testsrc2=s=640x360:d=1:r=1");

test("files dropped on the timeline upload and land there, in their order", async ({
  page,
  project,
}) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const long = media("long.mp4", "testsrc2=s=1280x720:r=30:d=6", "sine=440:d=6");
  const short = media("short.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2");
  const song = media("under.wav", "sine=220:d=14");
  // The first one is the slowest, and still comes first.
  const release = await holdUploads(page);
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
  release();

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

const namesOn = (doc: ProjectDoc, role: string) =>
  doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips.map((c) => c.name));

test("a short sound gets a row for effects, and undo takes both away", async ({
  page,
  project,
}) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const { tracks: before } = await project.doc();
  const video = media("walk.mp4", "testsrc2=s=320x180:r=30:d=2");
  const sound = media("door.wav", "sine=330:d=1");
  await dropFiles(page, "Main", 200, [file(video), file(sound)]);
  await expect
    .poll(async () => namesOn(await project.doc(), "sfx"), { timeout: 25_000 })
    .toEqual([basename(sound)]);
  expect(namesOn(await project.doc(), "main")).toEqual([basename(video)]);
  await expect(page.getByRole("row", { name: "Effects" })).toBeVisible();

  // Each file is one step.
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect.poll(async () => namesOn(await project.doc(), "sfx")).toEqual([]);
  await undo.click();
  await expect.poll(async () => (await project.doc()).tracks).toEqual(before);
});

test("a file that lands does not disturb typing", async ({ page, project }) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const release = await holdUploads(page);
  const still = picture();
  await dropFiles(page, "Main", 200, [file(still)]);
  await expect(page.getByTestId("arriving")).toHaveCount(1);
  await page.keyboard.press("t");
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.type("Lat");
  release();
  await expect(page.getByTestId("arriving")).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => namesOn(await project.doc(), "main")).toEqual([basename(still)]);
  await page.keyboard.type("te art");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Latte art");
  await field.blur();
  await expect
    .poll(async () =>
      (await project.doc()).tracks.flatMap((t) =>
        t.clips.flatMap((c) => (c.type === "text" ? c.text : [])),
      ),
    )
    .toEqual(["Latte art"]);
});

test("files that cannot finish are skipped, each with its reason", async ({ page, project }) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const still = readFileSync(picture());
  const assets = async (): Promise<{ id: string; name: string }[]> =>
    (await page.request.get(`/api/assets?projectId=${project.id}`)).json();
  let refused = "";
  const release = await holdUploads(page);
  await page.route("**/upload?offset=*", (route) =>
    route.request().url().includes(refused)
      ? route.fulfill({
          status: 413,
          json: { error: { code: "storage_full", message: "Your storage is full." } },
        })
      : route.fallback(),
  );
  await page.route("**/api/assets/*/upload", async (route) => {
    // Nothing is sent before it is known which file is refused.
    while (!refused) await new Promise((done) => setTimeout(done, 50));
    await route.fallback();
  });
  await dropFiles(page, "Main", 200, [
    ["refused.png", still],
    ["deleted.png", still],
    ["good.png", still],
    ["notes.txt", still],
    ["table.xls", still],
  ]);
  await expect(page.getByTestId("arriving")).toHaveCount(3);
  for (const name of ["notes.txt", "table.xls"]) {
    await expect(
      page
        .getByText(`We can't read ${name}. Use MP4, MOV, WebM, JPG, PNG, MP3 or WAV.`, {
          exact: true,
        })
        .first(),
    ).toBeVisible();
  }
  const idOf = async (name: string) => (await assets()).find((a) => a.name === name)!.id;
  const deleted = await idOf("deleted.png");
  refused = await idOf("refused.png");
  await expect(
    page.getByText("refused.png was not added. Your storage is full.", { exact: true }).first(),
  ).toBeVisible();
  const origin = new URL(page.url()).origin;
  const answer = await page.request.delete(`/api/assets/${deleted}`, { headers: { origin } });
  expect(answer.ok()).toBe(true);
  await expect(page.getByText(/^deleted.png was not added\./).first()).toBeVisible();
  release();
  await expect
    .poll(async () => namesOn(await project.doc(), "main"), { timeout: 15_000 })
    .toEqual(["good.png"]);
  await expect(page.getByTestId("arriving")).toHaveCount(0);
});

test("a folder named like a video is refused, and the file after it lands", async ({
  page,
  project,
  browserName,
}, testInfo) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test drop a real folder");
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const folder = testInfo.outputPath("folder.mp4");
  mkdirSync(folder, { recursive: true });
  const lane = page.getByRole("row", { name: "Main" }).locator("[data-part=lane]");
  const box = (await lane.boundingBox())!;
  const browser = await page.context().newCDPSession(page);
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await browser.send("Input.dispatchDragEvent", {
      type,
      x: box.x + 200,
      y: box.y + box.height / 2,
      data: { items: [], files: [folder, resolve(picture())], dragOperationsMask: 1 },
    });
  }
  await expect(
    page.getByText(/^We can't open folder.mp4\. If it is a folder/).first(),
  ).toBeVisible();
  await expect
    .poll(async () => namesOn(await project.doc(), "main"), { timeout: 15_000 })
    .toEqual([basename(picture())]);
  await expect(page.getByTestId("arriving")).toHaveCount(0);
});

test("a song dropped before its video still ends with the video", async ({ page, project }) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const song = media("first.wav", "sine=220:d=14");
  const tall = media("tall.mp4", "testsrc2=s=360x640:r=30:d=2");
  await dropFiles(page, "Main", 200, [file(song), file(tall)]);
  await expect
    .poll(async () => namesOn(await project.doc(), "music"), { timeout: 25_000 })
    .toEqual([basename(song)]);
  const { canvas, tracks } = await project.doc();
  expect([canvas.width, canvas.height]).toEqual([1080, 1920]);
  const spans = tracks.flatMap((t) => t.clips.map((c) => [t.role, c.startMs, c.durationMs]));
  expect(spans.sort()).toEqual([
    ["main", 0, 2000],
    ["music", 0, 2000],
  ]);
});

test("files still on their way stay with the project they were dropped on", async ({
  page,
  project,
}) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const origin = new URL(page.url()).origin;
  const other = await page.request.post("/api/projects", {
    headers: { origin },
    data: { name: "Other" },
  });
  const { id } = await other.json();
  let started = 0;
  await page.route(/\/api\/assets$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
    started++;
  });
  const still = readFileSync(picture());
  await dropFiles(
    page,
    "Main",
    200,
    [1, 2, 3, 4, 5, 6].map((n): [string, Buffer] => [`${n}.png`, still]),
  );
  await expect(page.getByTestId("arriving").first()).toBeVisible();
  await page.getByRole("button", { name: "All projects" }).click();
  await page.getByRole("link", { name: "Other" }).click();
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  expect(started, "the drop was still going on").toBeLessThan(6);
  await expect.poll(() => started, { timeout: 15_000 }).toBe(6);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/assets?projectId=${project.id}`)).json()).length,
    )
    .toBe(6);
  await expect(page.getByTestId("arriving")).toHaveCount(0);
  const opened = await (await page.request.get(`/api/projects/${id}`)).json();
  expect(opened.doc.tracks.flatMap((t: { clips: unknown[] }) => t.clips)).toEqual([]);
});

test("a narrow window for a while does not lose dropped files", async ({ page, project }) => {
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  const release = await holdUploads(page);
  const still = picture();
  await dropFiles(page, "Main", 200, [file(still)]);
  await expect(page.getByTestId("arriving")).toHaveCount(1);
  await page.setViewportSize({ width: 600, height: 720 });
  await expect(page.getByRole("grid", { name: "Tracks" })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByTestId("arriving")).toHaveCount(1);
  release();
  await expect
    .poll(async () => namesOn(await project.doc(), "main"), { timeout: 15_000 })
    .toEqual([basename(still)]);
});
