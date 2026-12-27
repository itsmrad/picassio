import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, media, test, upload } from "./setup.ts";

const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test("an upload survives a lost connection and a reload", async ({ page, project }) => {
  const path = media("long.wav", "sine=440:r=48000:d=420");
  const name = basename(path);
  let parts = 0;
  // Two parts arrive, then the connection drops.
  await page.route("**/upload?offset=*", (route) =>
    ++parts > 2 ? route.abort() : route.continue(),
  );
  await upload(page, path);
  await expect(page.getByText(/^Paused at \d\d%/)).toBeVisible();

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

test("files that cannot be used say why, and can be removed", async ({ page, project }) => {
  const broken = media("broken.mp4", "color=s=64x64:d=1");
  writeFileSync(broken, "not a video");
  await upload(page, broken, "package.json");
  await expect(page.getByText(/We can't read package.json/).first()).toBeVisible();
  await expect(page.getByText(/not a video, picture, or sound file/)).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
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
});
