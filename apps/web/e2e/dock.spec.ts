import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { expect, media, test, upload } from "./setup.ts";

const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test("an upload survives a lost connection and a reload", async ({
  page,
  project,
  browserName,
}) => {
  test.skip(
    browserName === "webkit",
    "Tests run in a private window, where Safari keeps no files.",
  );
  const path = media("long.wav", "sine=440:r=48000:d=420");
  const name = basename(path);
  let parts = 0;
  // Two parts arrive, then the connection drops.
  await page.route("**/upload?offset=*", (route) =>
    ++parts > 2 ? route.abort() : route.continue(),
  );
  await upload(page, path);
  await expect(page.getByText(/^Offline, at \d\d%/)).toBeVisible();

  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  const offsets: string[] = [];
  await page.unroute("**/upload?offset=*");
  page.on("request", (r) => {
    if (r.method() === "PUT") offsets.push(new URL(r.url()).searchParams.get("offset")!);
  });
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByRole("button", { name: `Add ${name} to the timeline` })).toBeVisible({
    timeout: 20_000,
  });
  expect(offsets[0], "it continues where it stopped").toBe(String(32 * 1024 * 1024));

  await page.getByRole("button", { name: `More for ${name}` }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe(name);
  expect(hash(readFileSync(await saved.path()))).toBe(hash(readFileSync(path)));
  expect(project.id).toBeTruthy();
});

/** The upload stops after two parts, and this browser no longer has the file. */
async function loseUpload(page: Page, path: string) {
  let parts = 0;
  await page.route("**/upload?offset=*", (route) =>
    ++parts > 2 ? route.abort() : route.continue(),
  );
  await upload(page, path);
  await expect(page.getByText(/^Offline, at/)).toBeVisible();
  await page.evaluate(() => indexedDB.deleteDatabase("picassio-uploads"));
  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  await page.unroute("**/upload?offset=*");
}

test("an upload goes on only with the same file, not one of the same size", async ({
  page,
  project,
}) => {
  const path = media("lost.wav", "sine=440:r=48000:d=420");
  const other = media("same-size.wav", "sine=880:r=48000:d=420");
  expect(readFileSync(other).length).toBe(readFileSync(path).length);
  await loseUpload(page, path);
  await expect(page.getByText(/^Stopped at \d\d%/)).toBeVisible();
  const chooser = page.getByRole("listitem").locator("input[type=file]");
  await chooser.setInputFiles(other);
  await expect(page.getByText(/That is not the same file as/).first()).toBeVisible();
  await expect(page.getByText(/^Stopped at \d\d%/)).toBeVisible();
  await chooser.setInputFiles(path);
  const card = page.getByRole("button", { name: `Add ${basename(path)} to the timeline` });
  await expect(card).toBeVisible({ timeout: 20_000 });
  const [asset] = await (await page.request.get(`/api/assets?projectId=${project.id}`)).json();
  const file = await page.request.get(`/api/assets/${asset.id}/files/original`);
  expect(hash(await file.body())).toBe(hash(readFileSync(path)));
});

test("a file that gets ready while the list is still loading is shown", async ({
  page,
  project,
}) => {
  const path = media("early.png", "testsrc2=s=640x360:d=1:r=1");
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Every answer is as old as its question, and arrives late.
  await page.route("**/api/assets?projectId=*", async (route) => {
    const response = await route.fetch();
    await released;
    // The page may have stopped waiting for this one.
    await route.fulfill({ response }).catch(() => {});
  });
  await page.reload();
  await upload(page, path);
  const status = async () =>
    (await (await page.request.get(`/api/assets?projectId=${project.id}`)).json())[0]?.status;
  await expect.poll(status, { timeout: 15_000 }).toBe("ready");
  release();
  await expect(
    page.getByRole("button", { name: `Add ${basename(path)} to the timeline` }),
  ).toBeVisible();
});

test("a file that is uploaded from elsewhere no longer counts as stopped", async ({
  page,
  project,
  baseURL,
}) => {
  const headers = { origin: baseURL! };
  const bytes = readFileSync(media("elsewhere.png", "testsrc2=s=640x360:d=1:r=1"));
  const file = { name: "elsewhere.png", mime: "image/png", sizeBytes: bytes.length };
  const data = { ...file, projectId: project.id };
  const { asset } = await (await page.request.post("/api/assets", { headers, data })).json();
  await page.reload();
  await expect(page.getByText(/^Stopped at 0%/)).toBeVisible();
  const address = `/api/assets/${asset.id}/upload`;
  await page.request.put(`${address}?offset=0`, { headers, data: bytes });
  await page.request.post(`${address}/finish`, { headers });
  await expect(page.getByRole("button", { name: "Add elsewhere.png to the timeline" })).toBeVisible(
    { timeout: 15_000 },
  );
});

test("cancelling without a connection keeps the upload, so it can go on", async ({
  page,
  project,
}) => {
  const path = media("cancel.wav", "sine=440:r=48000:d=420");
  await page.route("**/upload?offset=*", (route) => route.abort());
  await page.route("**/api/assets/ast_*", (route) =>
    route.request().method() === "DELETE" ? route.abort() : route.continue(),
  );
  await upload(page, path);
  await expect(page.getByText(/^Offline, at/)).toBeVisible();
  await page.getByRole("button", { name: /^Cancel upload/ }).click();
  await expect(page.getByText(/Can't reach the server/).first()).toBeVisible();
  await expect(page.getByText(/^Offline, at/)).toBeVisible();
  await page.unrouteAll();
  await expect(
    page.getByRole("button", { name: `Add ${basename(path)} to the timeline` }),
  ).toBeVisible({ timeout: 25_000 });
  expect(project.id).toBeTruthy();
});

test("files that cannot be used say why, and can be removed", async ({ page, project }) => {
  const broken = media("broken.mp4", "color=s=64x64:d=1");
  writeFileSync(broken, "not a video");
  await upload(page, broken, "index.html");
  await expect(page.getByText(/We can't read index.html/).first()).toBeVisible();
  await expect(page.getByText(/not a video, picture, or sound file/)).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  expect(Object.keys((await project.doc()).assets)).toEqual([]);
});

test("clips added one after another play one after another", async ({ page, project }) => {
  const video = media("clip.mp4", "testsrc2=s=320x180:r=30:d=4", "sine=440:d=4");
  await upload(page, video);
  const card = page.getByRole("button", { name: `Add ${basename(video)} to the timeline` });
  await card.dblclick();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  const first = (await project.doc()).tracks[0]!.clips[0]!.id;
  await card.press("Enter");
  await expect
    .poll(async () =>
      (await project.doc()).tracks[0]!.clips.map((c) => [c.id === first, c.startMs]),
    )
    .toEqual([
      [true, 0],
      [false, 4000],
    ]);

  // The playhead has not moved, so sound starts where the person is.
  const sound = media("under.wav", "sine=220:d=3");
  await upload(page, sound);
  await page.getByRole("button", { name: `Add ${basename(sound)} to the timeline` }).dblclick();
  const sounds = async () =>
    (await project.doc()).tracks.find((t) => t.role === "sfx")?.clips.map((c) => c.startMs);
  await expect.poll(sounds).toEqual([0]);
});

test("a picture with a clear background goes on top as a sticker", async ({ page, project }) => {
  const video = media("talk.mp4", "testsrc2=s=320x180:r=30:d=6", "sine=440:d=6");
  await upload(page, video);
  await page.getByRole("button", { name: `Add ${basename(video)} to the timeline` }).dblclick();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  // Clear on the left, red on the right.
  const clear = "color=red:s=64x64:r=1:d=1,format=rgba,geq=r=255:g=0:b=0:a='if(lt(X,32),0,255)'";
  const pictures = [media("sticker.png", clear), media("photo.png", "color=red:s=64x64:r=1:d=1")];
  await upload(page, ...pictures);
  const scales = async () =>
    (await project.doc()).tracks
      .filter((t) => t.role === "overlay")
      .flatMap((t) => t.clips.map((c) => "transform" in c && [c.startMs, c.transform.scale]));
  for (const [i, picture] of pictures.entries()) {
    await page.getByRole("button", { name: `More for ${basename(picture)}` }).click();
    await page.getByRole("menuitem", { name: "Add on top" }).click();
    await expect.poll(async () => (await scales()).length).toBe(i + 1);
  }
  expect(await scales()).toEqual([
    [0, 0.35],
    [0, 1],
  ]);
  expect((await project.doc()).tracks[0]!.clips).toHaveLength(1);
});

test("a panel that stops working leaves the others, also after a reload", async ({
  page,
  project,
}) => {
  await expect(page).toHaveURL(new RegExp(project.id));
  await upload(page, media("hum.wav", "sine=220:d=1"));
  await expect(
    page.getByRole("button", { name: /^Add .*hum\.wav to the timeline$/ }),
  ).toBeVisible();
  // No real answer looks like this.
  await page.route("**/api/assets?projectId=*", async (route) => {
    const assets = await (await route.fetch()).json();
    await route.fulfill({ json: assets.map((asset: object) => ({ ...asset, generation: {} })) });
  });
  await page.reload();
  await page.getByRole("tab", { name: "Generate" }).click();
  await expect(page.getByText("This part stopped working")).toBeVisible();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(
    page.getByRole("button", { name: /^Add .*hum\.wav to the timeline$/ }),
  ).toBeVisible();
});

test("a file from another project is in this one's lists as soon as it is used", async ({
  page,
  project,
  baseURL,
}) => {
  const tone = media("tone.wav", "sine=330:d=2");
  await upload(page, tone);
  const card = page.getByRole("button", { name: `Add ${basename(tone)} to the timeline` });
  await expect(card).toBeVisible();
  const made = await page.request.post("/api/projects", {
    headers: { origin: baseURL! },
    data: { name: "Second" },
  });
  const { id } = await made.json();
  expect(id).not.toBe(project.id);
  await page.goto(`/project/${id}`);
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByText("Nothing here yet")).toBeVisible();

  const from = async (name: string) => {
    await page.getByRole("combobox", { name: "Show media from" }).click();
    await page.getByRole("option", { name }).click();
  };
  await from("Everything");
  await card.dblclick();
  await from("This project");
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Attach a part of the video or a file" }).click();
  await page.getByRole("button", { name: basename(tone), exact: true }).click();
  await expect(page.getByRole("region", { name: "Chat" }).getByText(basename(tone))).toBeVisible();
});

test("an empty project opens on the library, any other on the last tab", async ({
  page,
  project: _,
}) => {
  const inspect = page.getByRole("tab", { name: "Inspect" });
  await inspect.click();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
  const tone = media("first.wav", "sine=440:d=2");
  await upload(page, tone);
  await page.getByRole("button", { name: `Add ${basename(tone)} to the timeline` }).dblclick();
  await expect(page.locator("[data-clip]")).toHaveCount(1);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await inspect.click();
  await page.reload();
  await expect(page.locator("[data-clip]")).toHaveCount(1);
  await expect(inspect).toHaveAttribute("aria-selected", "true");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("an empty library does not ask for a drop, and no field zooms the page in", async ({
    page,
    project: _,
  }) => {
    await page.getByRole("tab", { name: "Library" }).click();
    await expect(page.getByText("Add videos, pictures or sound.")).toBeVisible();
    await expect(page.getByText(/^Drop videos/)).toBeHidden();

    await page.getByRole("tab", { name: "Inspect" }).click();
    const fields = page.getByRole("tabpanel", { name: "Inspect" }).locator("input:visible");
    await expect(fields.first()).toBeVisible();
    const sizes = await fields.evaluateAll((all) =>
      all.map((e) => Number.parseFloat(getComputedStyle(e).fontSize)),
    );
    // An iPhone zooms in on a field with smaller text.
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
  });
});
