import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ClipOf, ProjectDoc } from "@picassio/core";
import { expect, type Locator, type Page, test } from "./base.ts";
import { FFMPEG } from "./ffmpeg.ts";
import { newProject, signUp } from "./helpers.ts";
import { media, upload } from "./setup.ts";

const FFPROBE = process.env.FFPROBE_PATH ?? join(homedir(), ".cache/picassio/bin/ffprobe");
const SUBTITLES = "1\n00:00:00,500 --> 00:00:03,000\nHello from the beach\n";

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });

test("a first video, from signing up to the finished file", async ({ page }, info) => {
  test.setTimeout(180_000);
  const video = media("beach.mp4", "testsrc2=s=1280x720:r=30:d=12", "sine=440:d=12");
  const music = media("tune.wav", "sine=220:d=5");
  const projectId = () => page.url().split("/").pop()!;
  const saved = async (): Promise<ProjectDoc> =>
    (await (await page.request.get(`/api/projects/${projectId()}`)).json()).doc;
  const clips = async (role: string) =>
    (await saved()).tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
  const main = async () => (await clips("main")) as ClipOf<"video">[];
  const onMain = page.getByRole("grid", { name: "Tracks" }).locator("[data-clip]");
  const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  // Home alone would go to the first tab while a tab has the focus.
  const toStart = () => page.getByRole("slider", { name: "Playhead" }).press("Home");
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await test.step("sign up", () => signUp(page));
  await test.step("create a project", () => newProject(page));

  await test.step("upload a video and put it on the timeline", async () => {
    await upload(page, video);
    await addToTimeline(page, video);
    await expect.poll(async () => (await main()).map((c) => c.durationMs)).toEqual([12_000]);
    await expect(onMain).toHaveCount(1);
  });

  await test.step("trim, split, and rearrange", async () => {
    await drag(page, onMain.first(), "end", -200);
    await expect.poll(async () => (await main())[0]!.durationMs).toBeLessThan(11_000);
    const [trimmed] = await main();
    const box = (await onMain.first().boundingBox())!;
    const ruler = (await page.getByRole("slider", { name: "Playhead" }).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.4, ruler.y + ruler.height / 2);
    await page.keyboard.press("s");
    await expect.poll(async () => (await main()).length).toBe(2);
    const [first, second] = await main();
    expect(first!.durationMs + second!.durationMs).toBe(trimmed!.durationMs);
    await drag(page, onMain.first(), "middle", box.width);
    await expect
      .poll(async () => (await main()).map((c) => [c.id, c.startMs]))
      .toEqual([
        [second!.id, 0],
        [first!.id, second!.durationMs],
      ]);
  });

  await test.step("add a title and captions", async () => {
    await tab("Graphics");
    await button("Add Title").click();
    await expect.poll(async () => (await main()).some((c) => c.name === "Title")).toBe(true);
    await tab("Captions");
    await page.getByLabel("Subtitle file").setInputFiles({
      name: "words.srt",
      mimeType: "application/x-subrip",
      buffer: Buffer.from(SUBTITLES),
    });
    await expect.poll(async () => (await clips("captions")).map((c) => c.startMs)).toEqual([500]);
  });

  await test.step("add music and turn it down", async () => {
    await toStart();
    await upload(page, music);
    await addToTimeline(page, music);
    const sound = async () =>
      (await saved()).tracks
        .flatMap((t) => t.clips)
        .filter((c): c is ClipOf<"audio"> => c.type === "audio")
        .map((c) => [c.startMs, c.gainDb]);
    await expect.poll(sound).toHaveLength(1);
    await tab("Inspect");
    const volume = page.getByRole("tabpanel").getByRole("spinbutton", { name: "Volume" });
    await volume.fill("-12");
    await volume.press("Enter");
    await expect.poll(async () => (await sound())[0]![1]).toBe(-12);
  });

  await test.step("play, and see the picture move", async () => {
    const canvas = page.getByRole("region", { name: "Preview" }).locator("canvas").first();
    await toStart();
    // Black until the copy that plays is made.
    await expect.poll(() => litShare(canvas), { timeout: 30_000 }).toBeGreaterThan(0.1);
    let last = await shown(canvas);
    await button("Play").click();
    for (let change = 0; change < 3; change++) {
      const { frame, picture } = last;
      await expect(async () => {
        last = await shown(canvas);
        expect(last.frame).toBeGreaterThan(frame);
        expect(last.picture === picture, "the picture stands still").toBe(false);
      }).toPass({ timeout: 3000, intervals: [100] });
    }
    expect(await litShare(canvas)).toBeGreaterThan(0.1);
    await button("Pause").click();
  });

  const before = await saved();
  await test.step("reload, and find everything as it was", async () => {
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    const shown = await page.locator("[data-clip]").count();
    await page.reload();
    await expect(page.locator("[data-clip]")).toHaveCount(shown);
    expect(await saved()).toEqual(before);
  });

  await test.step("ask for an edit, undo it, and redo it", async () => {
    // The usual model here is Claude Code, and its stand-in only follows lists of steps.
    await page.getByRole("button", { name: /^Model:/ }).click();
    await page.getByRole("menuitemradio", { name: /^Claude Haiku/ }).click();
    const box = page.getByPlaceholder("Describe a change");
    await box.fill("Cut the first two seconds");
    await box.press("Enter");
    await expect(button("Undo this turn")).toBeVisible({ timeout: 20_000 });
    const after = await saved();
    expect(lengthOf(after)).toBe(lengthOf(before) - 2000);
    await button("Undo").click();
    await expect.poll(saved).toEqual(before);
    await button("Redo").click();
    await expect.poll(saved).toEqual(after);
  });

  await test.step("export, download, and check the file", async () => {
    const length = lengthOf(await saved()) / 1000;
    const { width, height } = (await saved()).canvas;
    await button("Export").click();
    await page.getByRole("dialog").getByRole("button", { name: "Export", exact: true }).click();
    const ready = page.getByRole("dialog").getByRole("button", { name: /^Download MP4/ });
    await expect(ready).toBeVisible({ timeout: 90_000 });
    const started = page.waitForEvent("download");
    await ready.click();
    const file = info.outputPath("export.mp4");
    await (await started).saveAs(file);

    const { streams, format } = probe(file);
    const picture = streams.find((s) => s.codec_type === "video");
    expect(picture).toMatchObject({ width, height });
    expect(Math.abs(Number(format.duration) - length)).toBeLessThan(0.1);
    expect(streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
    expect(await brightness(file, length / 2)).toBeGreaterThan(30);
    expect(loudest(file)).toBeGreaterThan(-30);
  });
});

/** Adds a file from the library, once the server has prepared it. */
const addToTimeline = async (page: Page, path: string) => {
  const card = page.getByRole("button", { name: `Add ${basename(path)} to the timeline` });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.dblclick();
};

async function drag(page: Page, clip: Locator, from: "middle" | "end", by: number) {
  const box = (await clip.boundingBox())!;
  const x = from === "end" ? box.x + box.width - 4 : box.x + box.width / 2;
  const y = box.y + box.height * 0.7;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by, y, { steps: 10 });
  await page.mouse.up();
}

const lengthOf = (doc: ProjectDoc) =>
  Math.max(...doc.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)));

/** How much of the picture is not black, from 0 to 1. */
const litShare = (canvas: Locator) =>
  canvas.evaluate((element: HTMLCanvasElement) => {
    const { width, height } = element;
    const { data } = element.getContext("2d")!.getImageData(0, 0, width, height);
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! + data[i + 1]! + data[i + 2]! > 60) lit++;
    return lit / (width * height);
  });

/** The frame at the playhead, and the upper half of its picture, where no caption changes it. */
const shown = (canvas: Locator) =>
  canvas.evaluate((element: HTMLCanvasElement) => {
    const small = document.createElement("canvas");
    const { width, height } = element;
    small.width = 320;
    small.height = 90;
    small.getContext("2d")!.drawImage(element, 0, 0, width, height / 2, 0, 0, 320, 90);
    return { frame: Number(element.dataset.frame), picture: small.toDataURL() };
  });

const probe = (
  file: string,
): { streams: Array<Record<string, string | number>>; format: { duration: string } } =>
  JSON.parse(
    execFileSync(FFPROBE, ["-v", "error", "-of", "json", "-show_streams", "-show_format", file], {
      encoding: "utf8",
    }),
  );

/** The average of all grey levels in one frame, from 0 to 255. */
function brightness(file: string, seconds: number) {
  const frame = execFileSync(FFMPEG, [
    ...["-v", "error", "-ss", String(seconds), "-i", file, "-frames:v", "1"],
    ...["-vf", "scale=64:64", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
  ]);
  return frame.reduce((sum, level) => sum + level, 0) / frame.length;
}

/** The loudest sample in decibels. Silence is about -91. */
function loudest(file: string) {
  const samples = execFileSync(
    FFMPEG,
    [...["-v", "error", "-i", file, "-vn", "-ac", "1", "-f", "s16le", "-"]],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  let peak = 1;
  for (let i = 0; i + 1 < samples.length; i += 2)
    peak = Math.max(peak, Math.abs(samples.readInt16LE(i)));
  return 20 * Math.log10(peak / 32768);
}
