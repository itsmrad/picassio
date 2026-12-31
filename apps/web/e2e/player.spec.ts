import { writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { applyOps, Op, type OpInput } from "@picassio/core";
import { type Ctx, drawFrame, picturesAt } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { createServer } from "vite";
import { FPS, frameOf } from "./media.ts";
import { expect, type TestProject, test } from "./project.ts";
import { levels, listenIn, readNumber, record } from "./watch.ts";

const video = ({ assets }: TestProject, clip: object = {}): OpInput => ({
  type: "clip.add",
  trackId: "trk_main",
  clip: {
    type: "video",
    id: "v",
    assetId: assets.counter.id,
    startMs: 0,
    durationMs: 8000,
    ...clip,
  },
});
const proxyOf = (project: TestProject) => `**/api/assets/${project.assets.counter.id}/files/proxy`;
/** The words over the picture. The sign that something loads is a status too. */
const notes = ({ page }: TestProject) =>
  page
    .getByRole("region", { name: "Preview" })
    .getByRole("status")
    .and(page.locator(':not([aria-label="Loading"])'));

test("the frame at the playhead is the one the export draws", async ({ project }, info) => {
  const { page, assets, open, saved } = project;
  // Many digits: a font can have two widths of them, and the page's own text uses the other one.
  const digits = "On 11.11.1911 at 11:11 the 1,111 people of 1171 Main Street left";
  await open([
    video(project, {
      inMs: 3000,
      transform: { scale: 0.8, rotation: 6, crop: { left: 0.1 }, radius: 0.05 },
      color: { saturation: 0.3, temperature: 0.2 },
    }),
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id: "t", text: `धीमी कॉफ़ी ${digits}`, startMs: 0, durationMs: 4000 },
    },
    {
      type: "track.add",
      track: {
        id: "trk_graphics",
        kind: "visual",
        role: "overlay",
        name: "Graphics",
        clips: [
          {
            type: "graphic",
            id: "g",
            startMs: 0,
            durationMs: 4000,
            graphic: {
              template: "number",
              theme: "bench",
              content: { value: 68.5, suffix: "%", label: "of the city lives near a park" },
            },
            transform: { x: 0.7, y: 0.6, scale: 0.4 },
          },
        ],
      },
    },
    {
      type: "clip.add",
      trackId: "trk_captions",
      clip: {
        type: "caption",
        id: "c",
        startMs: 0,
        durationMs: 3000,
        words: digits
          .split(" ")
          .map((text, i) => ({ text, startMs: i * 200, endMs: (i + 1) * 200 })),
      },
    },
  ]);
  const frame = 45;
  for (let i = 0; i < frame; i++) await page.keyboard.press("ArrowRight");
  // At full size the picture on the screen has as many pixels as the export.
  await page.keyboard.press("z");
  const picture = page.locator("canvas[data-testid=picture]");
  await expect(picture).toHaveJSProperty("width", 1920);
  await expect.poll(async () => (await readNumber(page)).frame).toBe(frame);
  const shown = await picture.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

  registerFonts();
  const doc = await saved();
  const ms = (frame * 1000) / FPS;
  const [wanted] = picturesAt(doc, ms);
  const number = Math.floor(((wanted!.sourceMs + 1) * FPS) / 1000);
  const proxy = info.outputPath("proxy.mp4");
  const file = await page.request.get(`/api/assets/${assets.counter.id}/files/proxy`);
  await writeFile(proxy, await file.body());
  const image = await loadImage(await frameOf(proxy, number));
  const canvas = createCanvas(1920, 1080);
  drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, ms, {
    picture: ({ assetId }) =>
      assetId === assets.counter.id
        ? { image: image as never, width: image.width, height: image.height, opaque: true }
        : null,
  });

  const web = createCanvas(1920, 1080);
  web.getContext("2d").drawImage(await loadImage(shown), 0, 0);
  await info.attach("node", { body: canvas.toBuffer("image/png"), contentType: "image/png" });
  await info.attach("browser", { body: web.toBuffer("image/png"), contentType: "image/png" });
  const [a, b] = [canvas, web].map((c) => c.getContext("2d").getImageData(0, 0, 1920, 1080).data);
  let sum = 0;
  let off = 0;
  for (let i = 0; i < a!.length; i++) {
    const difference = Math.abs(a![i]! - b![i]!);
    sum += difference;
    if (difference > 32) off++;
  }
  console.log(
    `average difference ${((sum / a!.length) * (4 / 3)).toFixed(2)} of 255, ${((off / a!.length) * 100).toFixed(2)}% clearly off`,
  );
  expect(sum / a!.length).toBeLessThan(2);
  expect(off / a!.length).toBeLessThan(0.01);
});

test("a video inside a graphic shows its first picture", async ({ project }) => {
  const { page, assets, open } = project;
  const graphic = {
    template: "photo",
    theme: "signal",
    variant: "full",
    content: { image: assets.counter.id },
  };
  await open([
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "graphic", id: "g", startMs: 0, durationMs: 4000, graphic },
    },
  ]);
  // Where a picture is missing, the graphic is grey. This video is full of colours.
  const brightest = () =>
    page.getByTestId("picture").evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      let most = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        most = Math.max(most, Math.max(r, g, b) - Math.min(r, g, b));
      }
      return most;
    });
  await expect.poll(brightest, { timeout: 15_000 }).toBeGreaterThan(200);
});

test("music that repeats goes on without a dip", { tag: "@realtime" }, async ({ project }) => {
  const { page, assets, open } = project;
  await listenIn(page);
  // Its loudness swells every three seconds, so three seconds later it sounds the same.
  const part = (id: string, startMs: number): OpInput => ({
    type: "clip.add",
    trackId: "trk_music",
    clip: { type: "audio", id, assetId: assets.tone.id, startMs, durationMs: 3000, inMs: 3000 },
  });
  await open([part("a", 0), part("b", 3000)]);
  await page.keyboard.press("Space");
  await page.waitForTimeout(4500);
  const heard = await levels(page);
  const start = heard.find((l) => l.peak > 0.2)!.at;
  const around = heard.filter((l) => Math.abs(l.at - start - 3) < 0.2);
  expect(around.length).toBeGreaterThan(30);
  for (const { at, peak } of around) {
    // How loud the file itself is here, see `makeSound`.
    const tone = 0.35 + 0.3 * Math.sin((2 * Math.PI * (at - start)) / 3);
    expect(Math.abs(peak - tone), `${(at - start).toFixed(3)} s in`).toBeLessThan(0.02);
  }
});

test("one track can be heard alone", { tag: "@realtime" }, async ({ project }) => {
  const { page, open } = project;
  await listenIn(page);
  await open([video(project)]);
  await page.getByRole("button", { name: "Music", exact: true }).click();
  await page.getByRole("switch", { name: "Hear only this track" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Only Music is heard")).toBeVisible();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  expect((await record(page, 2000)).beeps).toEqual([]);
  await page.getByRole("button", { name: "Hear all" }).click();
  expect((await record(page, 2500)).beeps.length).toBeGreaterThanOrEqual(2);
});

test("a project that ends in a hidden tab leaves nothing running", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open } = project;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open([video(project, { durationMs: 3000 })]);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  // A hidden tab keeps what asks for the next frame, and runs it once it is seen again.
  await page.evaluate(() => {
    const real = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const held = new Map<number, FrameRequestCallback>();
    let last = 1e9;
    window.requestAnimationFrame = (run) => {
      held.set(++last, run);
      return last;
    };
    window.cancelAnimationFrame = (id) => void (held.delete(id) || cancel(id));
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    Object.assign(window, {
      show() {
        Object.defineProperty(document, "hidden", { value: false, configurable: true });
        window.requestAnimationFrame = real;
        for (const run of held.values()) real(run);
      },
    });
  });
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.evaluate(() => (window as unknown as { show(): void }).show());
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("a file that does not load is named, and shows once it does", async ({ project }) => {
  const { page, open } = project;
  await page.route(proxyOf(project), (route) => route.fulfill({ status: 404 }));
  await open([video(project, { inMs: 1000 })]);
  await expect(notes(project)).toContainText('"counter.mp4" did not load. Trying again.');
  await page.unroute(proxyOf(project));
  await expect.poll(async () => (await readNumber(page)).number, { timeout: 15_000 }).toBe(FPS);
  await expect(notes(project)).toBeEmpty();
});

test("a file that will never have a preview says why", async ({ project }) => {
  const { page, assets, open } = project;
  const { id } = assets.counter;
  const asset = await (await page.request.get(`/api/assets/${id}`)).json();
  let error: string | null = null;
  await page.route(/\/api\/assets\?projectId=/, (route) =>
    route.fulfill({ json: [{ ...asset, error, files: ["original", "thumb"] }] }),
  );
  // This one cannot play without a copy.
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  // Each of these streams ends at once, so the page connects again and hears what is new.
  const stream = { contentType: "text/event-stream" };
  await page.route("**/api/events?*", (route) =>
    route.fulfill({ ...stream, body: "retry: 500\n\n" }),
  );
  await open([video(project)]);
  await expect(notes(project)).toContainText('"counter.mp4" is getting ready.');
  error = "The previews took too long to make. You can still use the file.";
  await expect(notes(project)).toContainText(`"counter.mp4" has no preview. ${error}`);
});

test("the current frame is a picture at the size of the project, without handles", async ({
  project,
  baseURL,
}) => {
  const { page, open } = project;
  await open([video(project, { inMs: 2000, transform: { scale: 0.5 } })]);
  // The built app has no way in from outside, so this one runs from source.
  process.env.API_URL = baseURL;
  const vite = await createServer({
    cacheDir: "node_modules/.e2e-vite-player",
    logLevel: "error",
    server: { port: 0, hmr: false },
  });
  try {
    await vite.listen();
    await page.goto(new URL(new URL(page.url()).pathname, vite.resolvedUrls!.local[0]).href);
    await project.clip("v").click();
    await expect(page.getByTestId("stage-frame")).toBeVisible();
    await page.keyboard.press("z");
    await expect(page.locator("canvas[data-testid=picture]")).toHaveJSProperty("width", 1920);
    await expect.poll(async () => (await notes(project).allTextContents()).join("")).toBe("");
    const result = await page.evaluate(async () => {
      const { currentFrame } = await import("/src/preview/player.ts" as string);
      const image = await createImageBitmap((await currentFrame()) as Blob);
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const shown = document.querySelector<HTMLCanvasElement>("canvas[data-testid=picture]")!;
      const read = (from: { getImageData: CanvasRenderingContext2D["getImageData"] }) =>
        from.getImageData(0, 0, image.width, image.height).data;
      const [a, b] = [read(context as never), read(shown.getContext("2d")!)];
      let off = 0;
      for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 2) off++;
      const middle = 4 * (540 * image.width + 960);
      return { width: image.width, height: image.height, off, lit: a[middle + 3] };
    });
    expect(result).toEqual({ width: 1920, height: 1080, off: 0, lit: 255 });
  } finally {
    await vite.close();
  }
});

/** The list as it was before the preview was made, until `made` sends a real event. */
async function beforeCopy({ page, assets }: TestProject, files = ["original", "thumb"]) {
  const { id } = assets.counter;
  const asset = await (await page.request.get(`/api/assets/${id}`)).json();
  await page.route(/\/api\/assets\?projectId=/, (route) =>
    route.fulfill({ json: [{ ...asset, files }] }),
  );
  const asked: string[] = [];
  page.on("request", (r) => {
    const [, file] = /files\/(original|proxy|strip|peaks)/.exec(r.url()) ?? [];
    if (file && r.url().includes(id)) asked.push(file);
  });
  const made = () =>
    page.request.patch(`/api/assets/${id}`, {
      headers: { origin: new URL(page.url()).origin },
      data: { tags: ["ready"] },
    });
  return { asked, made };
}

test("a video plays from the original until its copy is made", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open } = project;
  const { asked, made } = await beforeCopy(project);
  await listenIn(page);
  await open([video(project, { inMs: 1000 })]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);
  await expect(notes(project)).toBeEmpty();
  await page.keyboard.press("Space");
  expect((await record(page, 2500)).beeps.length).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Space");
  expect(asked).toContain("original");
  expect(asked).not.toContain("proxy");

  const goTo20 = async () => {
    await page.keyboard.press("Home");
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await readNumber(page)).number).toBe(FPS + 20);
    return page.getByTestId("picture").evaluate((canvas: HTMLCanvasElement) => {
      const small = new OffscreenCanvas(160, 90).getContext("2d")!;
      small.drawImage(canvas, 0, 0, 160, 90);
      return [...small.getImageData(0, 0, 160, 90).data];
    });
  };
  const original = await goTo20();
  await made();
  await goTo20();
  await expect.poll(() => asked).toContain("proxy");
  // The copy is compressed once more, so its pixels are a little different, but not its colours.
  const difference = async () => {
    // The copy takes over only while the original is not being read, as between a person's presses.
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(300);
    const copy = await goTo20();
    return copy.reduce((sum, value, i) => sum + Math.abs(value - original[i]!), 0) / copy.length;
  };
  await expect.poll(difference, { timeout: 15_000 }).toBeGreaterThan(0);
  const off = await difference();
  console.log(`the copy differs by ${off.toFixed(2)} of 255`);
  expect(off).toBeLessThan(2);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS + 21);
});

test("a clip stays in the picture when its copy is made while another loads", async ({
  project,
}) => {
  const { page, assets, open } = project;
  const { asked, made } = await beforeCopy(project);
  /** Keeps a file back until the function it returns is called. */
  const hold = async (url: string) => {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    await page.route(url, async (route) => {
      await arrived;
      await route.continue();
    });
    return arrive;
  };
  const copyArrives = await hold(proxyOf(project));
  const otherArrives = await hold(`**/api/assets/${assets.tall.id}/files/proxy`);
  const transform = { y: 0.2, scale: 0.2 };
  const clip = { type: "video", id: "t", assetId: assets.tall.id, startMs: 200, transform };
  await open([
    video(project, { inMs: 1000 }),
    { type: "clip.add", trackId: "trk_overlay", clip: { ...clip, durationMs: 4000 } } as OpInput,
  ]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);
  expect(asked).not.toContain("proxy");
  await made();
  // The page knows of the copy once it asks for the other files made with it.
  await expect.poll(() => asked).toContain("strip");
  // Ten frames on, where the other clip shows too.
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => asked).toContain("proxy");
  // The original has been read by then, and the copy has time to take over.
  await page.waitForTimeout(700);
  copyArrives();
  await page.waitForTimeout(1000);
  // What is drawn first counts: the next change would draw it again, and hide a missing clip.
  const watching = record(page, 3000);
  otherArrives();
  const { seen } = await watching;
  expect(seen.map(({ frame, number }) => [frame, number])).toEqual([
    [0, FPS],
    [10, FPS + 10],
  ]);
});

test("a file that needs a copy says how far that is, and shows once it is made", {
  tag: "@realtime",
}, async ({ project }) => {
  const { page, assets, open } = project;
  const { asked, made } = await beforeCopy(project);
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  await page.route(/\/jobs\?type=asset\.ingest/, (route) =>
    route.fulfill({ json: [{ assetId: assets.counter.id, status: "running", progress: 0.42 }] }),
  );
  await open([video(project, { inMs: 1000 })]);
  await expect(notes(project)).toContainText('"counter.mp4" is getting ready, 42% done.');
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(5);
  await page.keyboard.press("Space");
  await page.keyboard.press("Home");
  expect(asked.filter((file) => file !== "original")).toEqual([]);
  // Asking again would not help, so it does so once.
  expect(asked).toHaveLength(1);

  await made();
  await expect.poll(async () => (await readNumber(page)).number, { timeout: 3000 }).toBe(FPS);
  await expect(notes(project)).toBeEmpty();
});

test("the finished parts of a copy play while the rest is made", async ({ project }) => {
  const { page, assets, open } = project;
  const { asked, made } = await beforeCopy(project, ["original", "thumb", "parts"]);
  const { id } = assets.counter;
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  await page.route(/\/jobs\?type=asset\.ingest/, (route) =>
    route.fulfill({ json: [{ assetId: id, status: "running", progress: 0.42 }] }),
  );
  // Only the first four seconds are there at first.
  let isWhole = false;
  await page.route(`**/api/assets/${id}/parts/parts.m3u8`, async (route) => {
    const response = await route.fetch();
    const list = await response.text();
    const first = list.slice(0, list.indexOf("parts3.m4s") + "parts3.m4s\n".length);
    await route.fulfill({ body: isWhole ? list : first, contentType: "text/plain" });
  });
  await listenIn(page);
  await open([video(project, { inMs: 1000 })]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);
  await expect(notes(project)).toBeEmpty();
  await page.keyboard.press("Space");
  expect((await record(page, 2000)).beeps.length).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Space");

  // Four seconds on, where there is nothing yet. Going back works at once.
  await page.keyboard.press("Home");
  for (let i = 0; i < 12; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect(notes(project)).toContainText('"counter.mp4" is getting ready, 42% done.');
  await page.keyboard.press("Home");
  await expect.poll(async () => (await readNumber(page)).number, { timeout: 2000 }).toBe(FPS);
  await expect(notes(project)).toBeEmpty();

  isWhole = true;
  for (let i = 0; i < 12; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await readNumber(page)).number, { timeout: 15_000 }).toBe(150);
  await expect(notes(project)).toBeEmpty();
  expect(asked).not.toContain("proxy");
  await made();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => asked).toContain("proxy");
  await expect.poll(async () => (await readNumber(page)).number).toBe(151);
});

test("the copy plays on when its parts are deleted", async ({ project }) => {
  const { page, assets, open } = project;
  const { asked, made } = await beforeCopy(project, ["original", "thumb", "parts"]);
  const { id } = assets.counter;
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  // One part is gone, so playing breaks off where the one before it ends.
  await page.route(`**/api/assets/${id}/parts/*`, (route) =>
    route.request().url().endsWith("parts4.m4s")
      ? route.fulfill({ status: 404 })
      : route.continue(),
  );
  await listenIn(page);
  await open([video(project, { inMs: 1000 })]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);

  // The copy is made while the parts before that play.
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(5);
  await made();
  await expect.poll(() => asked).toContain("proxy");
  await expect
    .poll(async () => (await readNumber(page)).number, { timeout: 15_000 })
    .toBeGreaterThan(FPS * 5);
  await expect(notes(project)).toBeEmpty();
  await page.keyboard.press("Space");
});

test("standing still on a part, the copy is opened before the part is deleted", async ({
  project,
}) => {
  const { page, assets, open } = project;
  const { asked, made } = await beforeCopy(project, ["original", "thumb", "parts"]);
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  await listenIn(page);
  await open([video(project, { inMs: 1000 })]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);
  expect(asked).not.toContain("proxy");
  await made();
  await expect.poll(() => asked).toContain("proxy");
  await page.route(`**/api/assets/${assets.counter.id}/parts/*`, (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.keyboard.press("Space");
  const { beeps, seen } = await record(page, 4000);
  expect(beeps.length).toBeGreaterThanOrEqual(2);
  expect(seen.at(-1)!.number).toBeGreaterThan(FPS * 2);
  await expect(notes(project)).toBeEmpty();
  await page.keyboard.press("Space");
});

test("sound goes on from the copy when a part is gone before that is open", async ({ project }) => {
  const { page, assets, open } = project;
  const { made } = await beforeCopy(project, ["original", "thumb", "parts"]);
  await page.route(/files\/original/, (route) => route.fulfill({ body: "not a video" }));
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(proxyOf(project), async (route) => {
    await arrived;
    await route.continue();
  });
  await listenIn(page);
  await open([video(project, { inMs: 1000 })]);
  await expect.poll(async () => (await readNumber(page)).number).toBe(FPS);
  await page.route(`**/api/assets/${assets.counter.id}/parts/*`, (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.keyboard.press("Space");
  await made();
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(5);
  arrive();
  // It beeps every second, and only the first beeps can fall in the time without a file.
  const { beeps } = await record(page, 4000);
  expect(beeps.length).toBeGreaterThanOrEqual(3);
  await expect(notes(project)).toBeEmpty();
  await page.keyboard.press("Space");
});

test("a deleted file and one the browser cannot play say so", async ({ project }) => {
  const { page, assets, open } = project;
  await page.addInitScript(() => {
    delete (window as { VideoDecoder?: unknown }).VideoDecoder;
  });
  await page.route(proxyOf(project), (route) =>
    route.fulfill({ body: "not a video", contentType: "video/mp4" }),
  );
  await open([video(project)]);
  await expect(notes(project)).toContainText('This browser cannot play "counter.mp4".');
  await page.route(`**/api/assets/${assets.counter.id}`, (route) =>
    route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Gone" } } }),
  );
  await expect(notes(project)).toContainText("was deleted", { timeout: 15_000 });
});

test("a file that is broken in the middle says so on the picture", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open } = project;
  await page.addInitScript(() => {
    const { decode } = VideoDecoder.prototype;
    VideoDecoder.prototype.decode = function (chunk) {
      if (chunk.timestamp > 2_500_000) throw new DOMException("Broken", "EncodingError");
      decode.call(this, chunk);
    };
  });
  await open([video(project)]);
  await expect.poll(async () => (await notes(project).allTextContents()).join("")).toBe("");
  await page.keyboard.press("Space");
  const problem = 'This part of "counter.mp4" cannot be played.';
  await expect(notes(project)).toContainText(problem, { timeout: 10_000 });
  await page.keyboard.press("Space");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(notes(project)).toBeEmpty();
});

test("the picture zooms to the pointer, and fits again", async ({ project }) => {
  const { page, open } = project;
  await open([video(project)]);
  const picture = page.getByTestId("picture");
  const fit = (await picture.boundingBox())!;
  await page.keyboard.press("z");
  await expect.poll(async () => (await picture.boundingBox())!.width).toBe(1920);
  await page.keyboard.press("z");
  await expect.poll(async () => (await picture.boundingBox())!.width).toBeCloseTo(fit.width, 0);

  const [x, y] = [fit.x + fit.width * 0.25, fit.y + fit.height * 0.25];
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -50);
  await page.keyboard.up("Control");
  await expect
    .poll(async () => (await picture.boundingBox())!.width)
    .toBeGreaterThan(fit.width * 4);
  const large = (await picture.boundingBox())!;
  expect((x - large.x) / large.width).toBeCloseTo(0.25, 1);
  expect((y - large.y) / large.height).toBeCloseTo(0.25, 1);
});

test("a project with many files keeps only a few open", { tag: "@realtime" }, async ({
  project,
  browserName,
}) => {
  const { page, assets, open } = project;
  await page.addInitScript(() => {
    const counts = { open: 0, most: 0 };
    Object.assign(window, { decoders: counts });
    window.VideoDecoder = class extends VideoDecoder {
      constructor(init: VideoDecoderInit) {
        super(init);
        counts.most = Math.max(counts.most, ++counts.open);
      }
      override close() {
        if (this.state !== "closed") counts.open--;
        super.close();
      }
    };
  });
  // Forty files with names of their own, all with the same content.
  await page.route(/\/api\/assets\/copy-\d+\/files\//, (route) =>
    route.continue({
      url: route
        .request()
        .url()
        .replace(/copy-\d+/, assets.counter.id),
    }),
  );
  const copies = Array.from({ length: 40 }, (_, i) => `copy-${i}`);
  // The server has no such files and would refuse them, so they join on the way to the page.
  const ops = [
    ...copies.map((id): OpInput => ({ type: "asset.add", asset: { ...assets.counter, id } })),
    ...copies.map((assetId, i) =>
      video(project, { id: `v${i}`, assetId, startMs: i * 500, durationMs: 500, inMs: i * 100 }),
    ),
  ].map((op) => Op.parse(op));
  await page.route(/\/api\/projects\/prj_\w+$/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, doc: applyOps(json.doc, ops) } });
  });
  await open([]);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("ArrowDown");
    if (i % 8 === 0)
      await expect.poll(async () => (await readNumber(page)).frame).toBe((i + 1) * 15);
  }
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(5);
  const { seen } = await record(page, 5000);
  const behind = seen
    .map(({ frame, number }) => Math.floor(frame / 15) * 3 + (frame % 15) - number)
    .filter((frames) => frames !== 0);
  console.log(`${seen.length} frames seen, ${behind.length} late`);
  // Without a graphics card a picture may be decoded late, and the one before stays a moment longer.
  for (const frames of behind) expect([1, 2]).toContain(frames);
  expect(behind.length).toBeLessThanOrEqual(browserName === "webkit" ? seen.length / 10 : 0);
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);
  const decoders = await page.evaluate(
    () => (window as unknown as { decoders: { open: number; most: number } }).decoders,
  );
  expect(decoders.open).toBe(0);
  expect(decoders.most).toBeLessThanOrEqual(12);
});
