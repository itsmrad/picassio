import type { Page } from "@playwright/test";
import { expect, test } from "./setup.ts";

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "only Chromium has a made-up microphone",
);

// A microphone that beeps once a second. The browser of the tests cannot ask, so it always allows.
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const recorder = (page: Page) => page.getByRole("region", { name: "Recorder" });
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

async function choose(page: Page, what: string) {
  await button(page, "Record").click();
  await page.getByRole("menuitem", { name: what, exact: true }).click();
}
async function startRecording(page: Page, what = "Your voice") {
  await choose(page, what);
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

  await choose(page, "Your voice");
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

test("jumping in the video ends the take, so that the rest is not in the wrong place", async ({
  page,
  project,
}) => {
  await project.edit(title);
  await expect(page.locator("[data-clip=title]")).toBeVisible();
  await startRecording(page);
  await recordFor(page, "0:03");
  await page.keyboard.press("Home");
  await expect(
    recorder(page).getByText(/^The recording stopped because the video jumped/),
  ).toBeVisible();
  await expect(button(page, "Keep")).toBeVisible();
});

test("the microphone is let go when the library is left before the recording", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await choose(page, "Your voice");
  await expect(button(page, "Start recording")).toBeVisible();
  // Without a video, nothing plays, and the text does not promise it.
  await expect(recorder(page).getByText(/^There is no video after the playhead/)).toBeVisible();
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(button(page, "Record")).toBeVisible();
  await expect(recorder(page)).toHaveCount(0);
});

test("a recording that the browser refuses to start can be tried again", async ({
  page,
  project,
}) => {
  await project.edit(title);
  await expect(page.locator("[data-clip=title]")).toBeVisible();
  await page.evaluate(() => {
    const { start } = MediaRecorder.prototype;
    MediaRecorder.prototype.start = () => {
      // Only the first time.
      MediaRecorder.prototype.start = start;
      throw new DOMException("No", "NotSupportedError");
    };
  });
  await choose(page, "Your voice");
  await button(page, "Start recording").click();
  await expect(page.getByText(/^The microphone did not start/)).toBeVisible();
  await button(page, "Try again").click();
  await button(page, "Start recording").click();
  await recordFor(page, "0:01");
  await button(page, "Stop").click();
  await expect(button(page, "Keep")).toBeVisible();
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

/** Records for two seconds, keeps it, and returns the file once the server has looked at it. */
async function recorded(page: Page, projectId: string, what: string) {
  await startRecording(page, what);
  await expect(page.getByLabel("What is recorded")).toHaveJSProperty("paused", false);
  await recordFor(page, "0:02");
  await shot(page, what);
  await button(page, "Stop").click();
  await expect(page.getByLabel("Your recording")).toBeVisible();
  await shot(page, `${what}, done`);
  await button(page, "Keep").click();
  const assets = async () =>
    (await page.request.get(`/api/assets?projectId=${projectId}`)).json() as Promise<
      { kind: string; status: string; hasAudio: boolean; name: string; durationMs: number }[]
    >;
  await expect.poll(async () => (await assets())[0]?.status, { timeout: 20_000 }).toBe("ready");
  return (await assets())[0]!;
}

test("the camera is recorded with its sound, and goes to the library only", async ({
  page,
  project,
}) => {
  const file = await recorded(page, project.id, "Your camera");
  expect(file).toMatchObject({ kind: "video", hasAudio: true });
  expect(file.name).toMatch(/^Camera /);
  expect(file.durationMs).toBeGreaterThan(1500);
  expect((await project.doc()).tracks.flatMap((t) => t.clips)).toEqual([]);
});

/** A browser without a screen has nothing to share, so a drawing with a tone stands in for it. */
const shareDrawing = (page: Page) =>
  page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      let step = 0;
      setInterval(() => {
        context.fillStyle = step++ % 2 ? "red" : "blue";
        context.fillRect(0, 0, 300, 150);
      }, 50);
      const stream = canvas.captureStream(30);
      const audio = new AudioContext();
      const sound = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(sound);
      tone.start();
      stream.addTrack(sound.stream.getAudioTracks()[0]!);
      Object.assign(window, { shared: stream });
      return stream;
    };
  });
/** What the browser does when the person stops sharing: the sound ends before the picture. */
const stopSharing = (page: Page) =>
  page.evaluate(() => {
    const { shared } = window as unknown as { shared: MediaStream };
    for (const track of [...shared.getAudioTracks(), ...shared.getVideoTracks()]) {
      track.stop();
      track.dispatchEvent(new Event("ended"));
    }
  });

test("the screen is recorded with and without the voice", async ({ page, project }) => {
  await shareDrawing(page);
  const both = await recorded(page, project.id, "Your screen and voice");
  expect(both).toMatchObject({ kind: "video", hasAudio: true });

  // Ending the sharing in the browser ends the recording.
  await startRecording(page, "Your screen");
  await expect(page.getByRole("meter")).toHaveCount(0);
  await recordFor(page, "0:01");
  await stopSharing(page);
  await expect(button(page, "Keep")).toBeVisible();
});

test("the end of the sharing is not taken for a lost microphone", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await shareDrawing(page);
  await startRecording(page, "Your screen and voice");
  await recordFor(page, "0:01");
  await stopSharing(page);
  await expect(button(page, "Keep")).toBeVisible();
  await expect(page.getByText(/disconnected/)).toHaveCount(0);
  await button(page, "Discard").click();

  await choose(page, "Your screen and voice");
  await expect(button(page, "Start recording")).toBeVisible();
  await stopSharing(page);
  await expect(recorder(page)).toHaveCount(0);
});

/** Shares the screen, and leaves the question about the microphone open until `answer`. */
async function askAboutMicrophone(page: Page) {
  await shareDrawing(page);
  await page.evaluate(() => {
    const { mediaDevices } = navigator;
    const ask = mediaDevices.getUserMedia.bind(mediaDevices);
    mediaDevices.getUserMedia = (what) =>
      new Promise((allow, refuse) => {
        const answer = (allowed: boolean) =>
          allowed
            ? ask(what).then(allow, refuse)
            : refuse(new DOMException("Permission denied", "NotAllowedError"));
        Object.assign(window, { answer });
      });
  });
  await choose(page, "Your screen and voice");
  await page.waitForFunction(() => "answer" in window);
}
const answer = (page: Page, allowed: boolean) =>
  page.evaluate(
    (allowed) => (window as unknown as { answer(allowed: boolean): void }).answer(allowed),
    allowed,
  );

test("sharing that stops at the question about the microphone closes the recorder", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await askAboutMicrophone(page);
  await stopSharing(page);
  await answer(page, true);
  await expect(recorder(page)).toHaveCount(0);
});

test("cancelling at the question about the microphone ends that sharing only", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await askAboutMicrophone(page);
  await button(page, "Cancel").click();
  const states = () =>
    page.evaluate(() =>
      (window as unknown as { shared: MediaStream }).shared.getTracks().map((t) => t.readyState),
    );
  await expect.poll(states).toEqual(["ended", "ended"]);

  // The old question, answered late, leaves the next sharing alone.
  await choose(page, "Your screen");
  await expect(button(page, "Start recording")).toBeVisible();
  await answer(page, false);
  await expect(button(page, "Start recording")).toBeVisible();
  expect(await states()).toEqual(["live", "live"]);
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
  await choose(page, "Your voice");
  await expect(page.getByText(/^Your browser does not allow the microphone/)).toBeVisible();
  await shot(page, "refused");
  await button(page, "Try again").click();
  await expect(button(page, "Start recording")).toBeVisible();
  await button(page, "Cancel").click();
  await expect(button(page, "Record")).toBeFocused();
});
