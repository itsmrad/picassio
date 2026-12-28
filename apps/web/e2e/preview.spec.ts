import type { OpInput } from "@picassio/core";
import { FPS } from "./media.ts";
import { expect, type TestProject, test } from "./project.ts";
import { listenIn, maySkip, readNumber, record } from "./watch.ts";

/** Longer for a careful look: `WATCH_SECONDS=60 npx playwright test --no-deps -g together`. */
const SECONDS = Number(process.env.WATCH_SECONDS ?? 10);

interface Part {
  startMs: number;
  durationMs: number;
  inMs: number;
}

/** With the sound device of CI, Firefox stopped answering in 8 of 64 tries of the tests that use this. */
const FREEZES = "Firefox can freeze here with the sound device of CI";

/** Four-second pieces that jump about in the file, so that every cut can be seen and heard. */
const pieces = (seconds: number): Part[] =>
  Array.from({ length: Math.ceil(seconds / 4) }, (_, i) => ({
    startMs: i * 4000,
    durationMs: 4000,
    inMs: ((i * 7) % 15) * 1000,
  }));
const onMain = ({ assets }: TestProject, parts: Part[]) =>
  parts.map(
    (part, i): OpInput => ({
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "video", id: `p${i}`, assetId: assets.counter.id, ...part },
    }),
  );
const sourceFrame = (parts: Part[], frame: number) => {
  const ms = (frame * 1000) / FPS;
  const part = parts.find((p) => ms >= p.startMs - 0.5 && ms < p.startMs + p.durationMs - 0.5)!;
  return Math.round(((ms - part.startMs + part.inMs) * FPS) / 1000);
};

test("stepping and jumping show exactly the frame asked for", async ({ project }) => {
  const { page, open } = project;
  const parts = pieces(12);
  await open(onMain(project, parts));
  const shows = async (frame: number) => {
    await expect.poll(async () => (await readNumber(page)).frame).toBe(frame);
    expect((await readNumber(page)).number).toBe(sourceFrame(parts, frame));
  };
  await shows(0);
  for (let frame = 1; frame <= 5; frame++) {
    await page.keyboard.press("ArrowRight");
    await shows(frame);
  }
  await page.keyboard.press("ArrowDown");
  await shows(4 * FPS);
  // The last frame before the cut belongs to the clip before.
  await page.keyboard.press("ArrowLeft");
  await shows(4 * FPS - 1);
  await page.keyboard.press("Shift+ArrowRight");
  await shows(4 * FPS + 9);
  await page.keyboard.press("End");
  await shows(12 * FPS - 1);
});

test("a title has its own font while the large font of another clip is on its way", async ({
  project,
}) => {
  const { page, open } = project;
  const title = (id: string, text: string, startMs: number): OpInput => ({
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { type: "text", id, text, startMs, durationMs: 1000 },
  });
  await open([title("plain", "My day", 0), title("emoji", "\u{1F600}", 1000)]);
  const picture = page.getByTestId("picture");
  const shown = () => picture.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await page.waitForFunction(() => {
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
    return ["Inter", "Noto Color Emoji"].every((name) => loaded.some((f) => f.includes(name)));
  });
  // Away and back, so that this picture was surely drawn with the fonts.
  await page.keyboard.press("ArrowRight");
  await expect(picture).toHaveAttribute("data-frame", "1");
  await page.keyboard.press("ArrowLeft");
  await expect(picture).toHaveAttribute("data-frame", "0");
  const wanted = await shown();

  let arrive = () => {};
  const held = new Promise<void>((done) => {
    arrive = done;
  });
  const asked = page.waitForRequest("**/noto-color-emoji-*.woff2");
  await page.route("**/noto-color-emoji-*.woff2", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await asked;
  await expect.poll(async () => (await shown()) === wanted).toBe(true);
  arrive();
});

test("picture and sound stay together, across cuts", { tag: "@realtime" }, async ({
  project,
  browserName,
}) => {
  test.setTimeout((SECONDS + 30) * 1000);
  const { page, open } = project;
  const parts = pieces(SECONDS + 4);
  await listenIn(page);
  await open(onMain(project, parts));
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  const { seen, beeps } = await record(page, SECONDS * 1000);

  const wrong = seen.filter((s) => s.number !== sourceFrame(parts, s.frame));
  const expected = seen.at(-1)!.frame - seen[0]!.frame + 1;
  const missed = expected - seen.length;
  // Every second of the file beeps, and every piece starts on a whole second. The frame of that
  // second may have been skipped, so the nearest one says when it was due.
  const gaps = beeps.flatMap((heard) => {
    const { at, frame } = seen.reduce((a, b) =>
      Math.abs(b.at - heard) < Math.abs(a.at - heard) ? b : a,
    );
    const due = at + ((Math.round(frame / FPS) * FPS - frame) * 1000) / FPS;
    return Math.abs(at - heard) < 100 ? [heard - due] : [];
  });
  console.log(
    `${expected} frames, ${missed} missed, ${wrong.length} wrong; ${gaps.length} beeps, sound after picture by ${Math.min(...gaps).toFixed(1)} to ${Math.max(...gaps).toFixed(1)} ms`,
  );
  expect(gaps.length).toBeGreaterThanOrEqual(SECONDS - 2);
  for (const gap of gaps) expect(Math.abs(gap)).toBeLessThan(1000 / FPS);
  expect(wrong).toEqual([]);
  // The short run also has to pass on small, shared machines.
  const usual = process.env.WATCH_SECONDS ? 0.01 : 0.05;
  expect(missed / expected).toBeLessThan(maySkip(browserName, usual));
});

test("a sped-up clip plays every beep at the right moment", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open } = project;
  const { counter } = project.assets;
  await listenIn(page);
  await open([
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        type: "video",
        id: "fast",
        assetId: counter.id,
        startMs: 0,
        durationMs: 8000,
        speed: 2,
      },
    },
  ]);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  const { seen, beeps } = await record(page, 5000);
  // A busy machine may decode one late, and then the picture before stays a moment longer.
  const late = seen.filter(({ frame, number }) => number !== frame * 2);
  for (const { frame, number } of late) expect([1, 2, 3, 4]).toContain(frame * 2 - number);
  expect(late.length / seen.length).toBeLessThan(0.05);
  const gaps = beeps.slice(1).map((at, i) => at - beeps[i]!);
  expect(gaps.length).toBeGreaterThanOrEqual(7);
  for (const gap of gaps) expect(Math.abs(gap - 500)).toBeLessThan(25);
});

test("a loop starts again without a hole in picture or sound", { tag: "@realtime" }, async ({
  project,
  browserName,
}) => {
  test.skip(browserName === "firefox", FREEZES);
  const { page, open } = project;
  await listenIn(page);
  await open(onMain(project, [{ startMs: 0, durationMs: 2000, inMs: 5000 }]));
  await page.getByRole("button", { name: "Loop" }).click();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  // A busy browser reports late that the sound device has started. That is no reason to start again.
  await page.evaluate(() => {
    const { audio } = window as unknown as { audio: AudioContext };
    audio.dispatchEvent(new Event("statechange"));
  });
  const { seen, beeps } = await record(page, 6000);
  expect(seen.length).toBeGreaterThan(6 * FPS * (1 - maySkip(browserName, 0.03)));
  for (const { frame, number } of seen) expect(number).toBe(150 + frame);
  const gaps = beeps.slice(1).map((at, i) => at - beeps[i]!);
  expect(gaps.length).toBeGreaterThanOrEqual(4);
  for (const gap of gaps) expect(Math.abs(gap - 1000)).toBeLessThan(5);
});

test("a title can be dragged, resized, turned, and typed on the picture", async ({ project }) => {
  const { page, open, saved } = project;
  await open([
    ...onMain(project, pieces(4)),
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: {
        type: "text",
        id: "title",
        text: "Title",
        startMs: 0,
        durationMs: 4000,
        transform: { x: 0.3, y: 0.3 },
      },
    },
  ]);
  const title = async () => {
    const clips = (await saved()).tracks.flatMap((t) => t.clips);
    return clips.find((c) => c.id === "title") as Extract<(typeof clips)[number], { type: "text" }>;
  };
  const picture = (await page.getByTestId("picture").boundingBox())!;
  const at = (x: number, y: number) =>
    [picture.x + x * picture.width, picture.y + y * picture.height] as const;
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(...to, { steps: 4 });
  };
  // Four pixels off the middle, so it is pulled there.
  const [middleX, middleY] = at(0.5, 0.5);
  await drag(at(0.3, 0.3), [middleX + 4, middleY - 4]);
  await expect(page.getByTestId("stage-guide")).toHaveCount(2);
  await page.mouse.up();
  await expect.poll(async () => (await title()).transform).toMatchObject({ x: 0.5, y: 0.5 });

  const frame = page.getByTestId("stage-frame");
  const box = (await frame.boundingBox())!;
  const corner = [box.x + box.width, box.y + box.height] as const;
  await drag(corner, [corner[0] + box.width / 2, corner[1] + box.height / 2]);
  await page.mouse.up();
  await expect.poll(async () => (await title()).transform.scale).toBeCloseTo(2, 1);

  const knob = (await frame.locator("[data-part=rotate]").boundingBox())!;
  await page.keyboard.down("Shift");
  await drag([knob.x + 7, knob.y + 7], [middleX - 100, middleY + 2]);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await title()).transform.rotation).toBe(90);

  await page.mouse.dblclick(middleX, middleY);
  await page.getByRole("textbox", { name: "Text" }).fill("Slow pour");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await title()).text).toBe("Slow pour");
  expect((await title()).transform.opacity).toBe(1);

  await frame.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await title()).transform.x).toBeCloseTo(0.5 + 10 / 1920, 4);
});

test("playing goes on when the window becomes narrow", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open } = project;
  await open(onMain(project, pieces(16)));
  const frame = () => page.getByTestId("picture").getAttribute("data-frame").then(Number);
  await page.keyboard.press("Space");
  await expect.poll(frame).toBeGreaterThan(5);
  // The other layout has a picture of its own.
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
  const before = await frame();
  await expect.poll(frame).toBeGreaterThan(before + 10);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("a graphic can be dragged on the picture, and one undo brings it back", async ({
  project,
}) => {
  const { page, open, saved } = project;
  await open([
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: {
        type: "graphic",
        id: "g",
        startMs: 0,
        durationMs: 4000,
        graphic: { template: "title", theme: "riso", content: { title: "Slow pour" } },
        transform: { x: 0.4, y: 0.4, scale: 0.5 },
      },
    },
  ]);
  const place = async () => {
    const clip = (await saved()).tracks.flatMap((t) => t.clips).find((c) => c.id === "g")!;
    return "transform" in clip && [clip.transform.x, clip.transform.y];
  };
  const picture = (await page.getByTestId("picture").boundingBox())!;
  const [x, y] = [picture.x + 0.4 * picture.width, picture.y + 0.4 * picture.height];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 0.17 * picture.width, y + 0.21 * picture.height, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => ((await place()) as number[]).map((n) => Math.round(n * 100)))
    .toEqual([57, 61]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(place).toEqual([0.4, 0.4]);
});

test("arrow keys and dragging move everything that is selected and not locked", async ({
  project,
}) => {
  const { page, open, saved } = project;
  const heights = { a: 0.3, b: 0.6, locked: 0.85 };
  await open([
    ...Object.entries(heights).flatMap(([id, y]): OpInput[] => [
      {
        type: "track.add",
        track: { id: `trk_${id}`, kind: "visual", role: "overlay", name: id, clips: [] },
      },
      {
        type: "clip.add",
        trackId: `trk_${id}`,
        clip: {
          type: "text",
          id,
          text: id,
          startMs: 0,
          durationMs: 4000,
          transform: { x: 0.5, y },
        },
      },
    ]),
    { type: "track.update", trackId: "trk_locked", patch: { locked: true } },
  ]);
  const picture = (await page.getByTestId("picture").boundingBox())!;
  const at = (y: number) =>
    [picture.x + picture.width / 2, picture.y + y * picture.height] as const;
  await page.mouse.click(...at(heights.locked));
  await page.keyboard.down("Shift");
  await page.mouse.click(...at(heights.b));
  await page.mouse.click(...at(heights.a));
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("stage-frame")).toHaveCount(3);
  const places = async () => {
    const clips = (await saved()).tracks.flatMap((t) => t.clips);
    const x = (id: string) => {
      const clip = clips.find((c) => c.id === id)!;
      return "transform" in clip && Math.round(clip.transform.x * 1920);
    };
    return [x("a"), x("b"), x("locked")];
  };
  await page.locator('[data-framed="a"]').focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(places).toEqual([970, 970, 960]);

  const [x, y] = at(heights.a);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await places())[0]).toBeGreaterThan(1000);
  const [a, b, locked] = await places();
  expect(b).toBe(a);
  expect(locked).toBe(960);
});

test("on a phone the corners of a small title leave it free to drag", async ({ project }) => {
  const { page, open, saved } = project;
  await open([
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: {
        type: "text",
        id: "t",
        text: "Hi",
        style: { size: 0.05 },
        startMs: 0,
        durationMs: 4000,
        transform: { x: 0.5, y: 0.5 },
      },
    },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const picture = (await page.getByTestId("picture").boundingBox())!;
  const [x, y] = [picture.x + picture.width / 2, picture.y + picture.height / 2];
  await page.mouse.click(x, y);
  const frame = (await page.getByTestId("stage-frame").boundingBox())!;
  for (const part of await page
    .getByTestId("stage-frame")
    .locator("[data-part], [data-finger]")
    .all()) {
    const box = (await part.boundingBox())!;
    const [across, down] = [
      Math.min(box.x + box.width, frame.x + frame.width) - Math.max(box.x, frame.x),
      Math.min(box.y + box.height, frame.y + frame.height) - Math.max(box.y, frame.y),
    ];
    expect(Math.min(across, down)).toBeLessThanOrEqual(3);
  }
  await page.mouse.move(frame.x + 4, frame.y + 4);
  await page.mouse.down();
  await page.mouse.move(frame.x + 64, frame.y + 4, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const clip = (await saved()).tracks.flatMap((t) => t.clips)[0]!;
      return "transform" in clip && [clip.transform.x > 0.6, clip.transform.scale];
    })
    .toEqual([true, 1]);
});

test("a drag ends when playing starts, and a deleted clip says so", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, open, saved, elsewhere } = project;
  await open([
    ...onMain(project, pieces(8)),
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id: "t", text: "Title", startMs: 0, durationMs: 8000 },
    },
  ]);
  const place = async () => {
    const clip = (await saved()).tracks.flatMap((t) => t.clips).find((c) => c.id === "t")!;
    return "transform" in clip && [clip.transform.x, clip.transform.y];
  };
  const before = await place();
  const picture = (await page.getByTestId("picture").boundingBox())!;
  const [x, y] = [
    picture.x + picture.width * (before as number[])[0]!,
    picture.y + picture.height * (before as number[])[1]!,
  ];
  const pull = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 80, y - 60, { steps: 5 });
    await expect(page.getByTestId("stage-frame")).not.toHaveCount(0);
  };
  await pull();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("stage-frame")).toHaveCount(0);
  await page.mouse.move(x - 160, y - 90, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("stage-frame")).toHaveCount(1);
  await page.mouse.click(picture.x + 5, picture.y + 5);
  // A click is enough for the arrow keys to move the clip, and nothing of the drag was kept.
  await page.mouse.click(x, y);
  await expect(page.getByTestId("stage-frame")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => ((await place()) as number[])[0])
    .toBeCloseTo((before as number[])[0]! + 1 / 1920, 6);
  expect(((await place()) as number[])[1]).toBeCloseTo((before as number[])[1]!, 6);

  await pull();
  await elsewhere([{ type: "clip.remove", clipIds: ["t"] }]);
  await expect(page.getByTestId("stage-frame")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByText("This clip or track was just deleted.").first()).toBeVisible();
});

test("a loop goes on in a tab that is not looked at", { tag: "@realtime" }, async ({ project }) => {
  const { page, open } = project;
  await listenIn(page);
  // What a browser does in the background: no frames, and timers once a second.
  await page.addInitScript(() => {
    const { requestAnimationFrame: frame, setInterval: every } = window;
    const page = window as unknown as { away: boolean };
    page.away = false;
    window.requestAnimationFrame = (run) => (page.away ? 0 : frame(run));
    window.setInterval = ((run: () => void, ms: number) =>
      every(run, Math.max(1000, ms))) as typeof setInterval;
  });
  await open(onMain(project, [{ startMs: 0, durationMs: 2000, inMs: 5000 }]));
  await page.getByRole("button", { name: "Loop" }).click();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  await page.evaluate(() => Object.assign(window, { away: true, heard: [] }));
  await page.waitForTimeout(9000);
  const beeps = await page.evaluate(() => (window as unknown as { heard: number[] }).heard);
  expect(beeps.length).toBeGreaterThanOrEqual(8);
  const gaps = beeps.slice(1).map((at, i) => at - beeps[i]!);
  for (const gap of gaps) expect(Math.abs(gap - 1)).toBeLessThan(0.005);
});

test("sound comes in when the device was slower than the files", { tag: "@realtime" }, async ({
  project,
}) => {
  const { page, assets, open } = project;
  await listenIn(page);
  await page.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state")!;
    let ready = false;
    Object.defineProperty(BaseAudioContext.prototype, "state", {
      get() {
        return ready ? real.get!.call(this) : "suspended";
      },
    });
    const { resume } = AudioContext.prototype;
    AudioContext.prototype.resume = async function () {
      await resume.call(this);
      if (ready) return;
      await new Promise((done) => setTimeout(done, 700));
      ready = true;
      this.dispatchEvent(new Event("statechange"));
    };
  });
  let slow = true;
  await page.route(`**/api/assets/${assets.counter.id}/files/proxy`, async (route) => {
    if (slow) await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await open(onMain(project, pieces(8)));
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  slow = false;
  await page.waitForTimeout(3500);
  const beeps = await page.evaluate(() => (window as unknown as { heard: number[] }).heard);
  expect(beeps.length).toBeGreaterThanOrEqual(3);
});

test("an edit while playing is seen and heard at once", { tag: "@realtime" }, async ({
  project,
  browserName,
}) => {
  const { page, open } = project;
  await listenIn(page);
  await open(onMain(project, pieces(16)));
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(2);
  await page.getByRole("button", { name: "Mute Main" }).click();
  const muted = await record(page, 2500);
  const last = muted.seen.at(-1)!.at;
  expect(muted.beeps.filter((at) => at > last - 2000)).toEqual([]);
  await page.keyboard.press("ControlOrMeta+z");
  const { seen, beeps } = await record(page, 3000);
  expect(beeps.filter((at) => at > seen[0]!.at).length).toBeGreaterThanOrEqual(2);
  // It never stopped: every frame is there.
  const passed = seen.at(-1)!.frame - seen[0]!.frame + 1;
  expect((passed - seen.length) / passed).toBeLessThan(maySkip(browserName, 0.04));
});

test("a browser without frame decoding still shows and plays the project", {
  tag: "@realtime",
}, async ({ project, browserName }) => {
  const { page, open } = project;
  await page.addInitScript(() => {
    delete (window as { VideoDecoder?: unknown }).VideoDecoder;
  });
  const parts = pieces(12);
  await listenIn(page);
  await open(onMain(project, parts));
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await readNumber(page)).number).toBe(sourceFrame(parts, 120));
  await page.keyboard.press("Space");
  await expect.poll(async () => (await readNumber(page)).frame).toBeGreaterThan(122);
  const { seen, beeps } = await record(page, 5000);
  const near = seen.filter((s) => Math.abs(s.number - sourceFrame(parts, s.frame)) <= 4);
  console.log(`${near.length} of ${seen.length} frames near the right one`);
  // The picture before a cut stays longer where fewer frames are drawn: see `maySkip`.
  expect(near.length / seen.length).toBeGreaterThan(browserName === "webkit" ? 0.75 : 0.9);
  expect(beeps.length).toBeGreaterThanOrEqual(4);
});

test("I and O loop a range, and J K L play both ways", { tag: "@realtime" }, async ({
  project,
  browserName,
}) => {
  test.skip(browserName === "firefox", FREEZES);
  const { page, open } = project;
  await open(onMain(project, pieces(12)));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("i");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("o");
  await expect(page.getByTestId("loop-range")).toBeVisible();
  await page.keyboard.press("l");
  await page.waitForTimeout(800);
  const looped = (await record(page, 2500)).seen.map((s) => s.frame);
  expect(Math.min(...looped)).toBe(120);
  expect(Math.max(...looped)).toBe(149);

  await page.keyboard.press("Shift+l");
  await expect(page.getByTestId("loop-range")).toBeHidden();
  await page.keyboard.press("l");
  await page.waitForTimeout(500);
  const fast = await record(page, 1000);
  const [first, last] = [fast.seen[0]!, fast.seen.at(-1)!];
  expect((last.frame - first.frame) / ((last.at - first.at) / 1000) / FPS).toBeCloseTo(2, 0);
  await page.keyboard.press("j");
  const back = (await record(page, 1000)).seen;
  expect(back.at(-1)!.frame).toBeLessThan(last.frame);
  await page.keyboard.press("k");
  await page.waitForTimeout(300);
  const { frame } = await readNumber(page);
  await page.waitForTimeout(200);
  expect((await readNumber(page)).frame).toBe(frame);
});
