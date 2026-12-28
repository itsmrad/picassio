import type { Page } from "@playwright/test";
import { expect, test } from "./setup.ts";

// A microphone that beeps once a second. The browser of the tests cannot ask, so it always allows.
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const recorder = (page: Page) => page.getByRole("region", { name: "Record your voice" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const frame = async (page: Page) =>
  Number(await page.getByTestId("picture").getAttribute("data-frame"));
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

/** A title to speak to, 20 seconds long. */
const title = {
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { type: "text", id: "title", text: "Hello", startMs: 0, durationMs: 20_000 },
} as const;

async function startRecording(page: Page) {
  await button(page, "Record").click();
  await button(page, "Start recording").click();
  await expect(recorder(page).getByRole("heading", { name: "Recording" })).toBeVisible();
}
const recordFor = (page: Page, time: string) =>
  expect(page.getByRole("timer")).toHaveText(time, { timeout: 10_000 });

test("a voice-over plays the video and lands where it was spoken", async ({ page, project }) => {
  await project.edit(title);
  await expect(page.locator("[data-clip=title]")).toBeVisible();
  const voices = async () =>
    (await project.doc()).tracks
      .filter((t) => t.role === "voice")
      .map((t) => t.clips.map((c) => c.startMs));

  await button(page, "Record").click();
  const level = page.getByRole("meter", { name: "Microphone level" });
  await expect
    .poll(async () => Number(await level.getAttribute("aria-valuenow")))
    .toBeGreaterThan(20);
  await shot(page, "ready");
  await button(page, "Start recording").click();
  await recordFor(page, "0:03");
  await shot(page, "recording");
  expect(await frame(page), "the video plays meanwhile").toBeGreaterThan(60);
  await button(page, "Stop").click();
  await expect(recorder(page).getByRole("heading", { name: "Your recording" })).toBeVisible();
  const stoppedAt = await frame(page);
  await shot(page, "done");
  await button(page, "Listen to your recording").click();
  await expect(button(page, "Stop your recording")).toBeVisible();

  await button(page, "Keep").click();
  await expect(button(page, "Record")).toBeFocused();
  await expect.poll(voices, { timeout: 20_000 }).toEqual([[expect.any(Number)]]);
  const { tracks } = await project.doc();
  const [clip] = tracks.find((t) => t.role === "voice")!.clips;
  expect(clip!.startMs).toBeLessThan(300);
  // What was seen last and what was said last belong together.
  expect(Math.abs(clip!.startMs + clip!.durationMs - (stoppedAt * 1000) / 30)).toBeLessThan(300);
  expect(clip!.name).toMatch(/^Voice-over \d/);

  // Said again over the first one: both are there to choose from.
  await page.keyboard.press("Home");
  await startRecording(page);
  await recordFor(page, "0:01");
  await button(page, "Stop").click();
  await button(page, "Keep").click();
  await expect.poll(async () => (await voices()).length, { timeout: 20_000 }).toBe(2);
});

test("pausing the video ends the take, and one that is discarded leaves nothing", async ({
  page,
  project,
}) => {
  await project.edit(title);
  await expect(page.locator("[data-clip=title]")).toBeVisible();
  await startRecording(page);
  await expect(page.locator("[data-told]")).toHaveText("Recording");
  await recordFor(page, "0:01");
  await page.getByRole("tab", { name: "Captions" }).click();
  await button(page, "Pause").click();
  await expect(
    page.getByText("Recording stopped. Keep or discard it in the Library.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Library" }).click();
  await button(page, "Discard").click();
  await expect(button(page, "Record")).toBeFocused();
  await expect.poll(() => frame(page), "ready to say it again").toBeLessThan(10);
  await page.reload();
  await expect(button(page, "Record")).toBeVisible();
  await expect(recorder(page)).toHaveCount(0);
  const assets = await page.request.get(`/api/assets?projectId=${project.id}`);
  expect(await assets.json()).toEqual([]);
});

test("a take outlives its page, and only one tab has it", async ({ page, project, context }) => {
  // Without a video there is nothing to play, and the voice is recorded all the same.
  await startRecording(page);
  await recordFor(page, "0:03");
  const other = await context.newPage();
  await other.goto(`/project/${project.id}`);
  await expect(button(other, "Record")).toBeVisible();
  await expect(recorder(other)).toHaveCount(0);

  await page.close();
  await other.reload();
  await expect(
    recorder(other).getByText("This recording was not kept when the page closed."),
  ).toBeVisible();
  await button(other, "Keep").click();
  const voice = async () =>
    (await project.doc()).tracks.find((t) => t.role === "voice")!.clips.map((c) => c.durationMs);
  await expect.poll(voice, { timeout: 20_000 }).toEqual([expect.any(Number)]);
  expect((await voice())[0]).toBeGreaterThan(1500);
  await other.reload();
  await expect(button(other, "Record")).toBeVisible();
  await expect(recorder(other)).toHaveCount(0);
});

test("a recording goes on in another panel and in a narrow window", async ({ page, project }) => {
  await project.edit(title);
  await expect(page.locator("[data-clip=title]")).toBeVisible();
  await startRecording(page);
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(recorder(page).getByRole("heading", { name: "Recording" })).toBeVisible();
  await recordFor(page, "0:03");
  await button(page, "Stop").click();
  await expect(button(page, "Keep")).toBeInViewport();
});

test("says what to do when the microphone is not allowed", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await page.evaluate(() => {
    const { mediaDevices } = navigator;
    mediaDevices.getUserMedia = async () => {
      // Only the first time.
      Reflect.deleteProperty(mediaDevices, "getUserMedia");
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });
  await button(page, "Record").click();
  await expect(page.getByText(/^Your browser does not allow the microphone/)).toBeVisible();
  await shot(page, "refused");
  await button(page, "Try again").click();
  await expect(button(page, "Start recording")).toBeVisible();
  await button(page, "Cancel").click();
  await expect(button(page, "Record")).toBeFocused();
});
