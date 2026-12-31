import type { OpInput } from "@picassio/core";
import { expect, pixels, type TestProject, test } from "./project.ts";

const three = ({ assets }: TestProject): OpInput[] => [
  ...["a", "b", "c"].map(
    (id, i): OpInput => ({
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        type: "video",
        id,
        assetId: assets.counter.id,
        startMs: i * 4000,
        durationMs: 4000,
        inMs: 2000,
      },
    }),
  ),
  {
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { type: "text", id: "title", text: "Title", startMs: 1000, durationMs: 2000 },
  },
];
const mod = "ControlOrMeta";

test("carrying a clip along the main track reorders it, undo and reload keep the truth", async ({
  project,
}) => {
  const { page, open, places, drag } = project;
  await open(three(project));
  const second = await pixels(project, "a", 4000, 1000);
  await drag(
    "a",
    { x: 3 * second },
    {
      before: async () => {
        await page.waitForTimeout(200);
        const [a, b] = [
          await project.clip("a").boundingBox(),
          await project.clip("b").boundingBox(),
        ];
        expect(b!.x).toBeLessThan(a!.x);
      },
    },
  );
  await expect.poll(() => places()).toEqual(["b 0-4000", "a 4000-8000", "c 8000-12000"]);
  // The title sat over "a" and moves with it.
  await expect.poll(() => places("trk_overlay")).toEqual(["title 5000-7000"]);

  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => places()).toEqual(["a 0-4000", "b 4000-8000", "c 8000-12000"]);
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect.poll(() => places()).toEqual(["b 0-4000", "a 4000-8000", "c 8000-12000"]);
  await page.reload();
  const [a, b] = [await project.clip("a").boundingBox(), await project.clip("b").boundingBox()];
  expect(b!.x).toBeLessThan(a!.x);
});

test("trimming both ends respects the source and closes the gap", async ({ project }) => {
  const { page, open, places, drag } = project;
  await open(three(project));
  const second = await pixels(project, "a", 4000, 1000);
  await drag("a", { x: -second }, { at: "end" });
  await expect.poll(() => places()).toEqual(["a 0-3000", "b 3000-7000", "c 7000-11000"]);
  await drag("b", { x: second }, { at: "start" });
  await expect.poll(() => places()).toEqual(["a 0-3000", "b 3000-6000", "c 6000-10000"]);
  // The source has two more seconds before the start of "c", and no more.
  await drag(
    "c",
    { x: -5 * second },
    {
      at: "start",
      before: () => expect(page.getByText("No more footage")).toBeVisible(),
    },
  );
  await expect.poll(() => places()).toEqual(["a 0-3000", "b 3000-6000", "c 6000-12000"]);
});

test("a title snaps to a cut, and Alt lets it pass", async ({ project }) => {
  const { page, open, places, drag } = project;
  await open(three(project));
  const second = await pixels(project, "a", 4000, 1000);
  await drag(
    "title",
    { x: second - 5 },
    {
      before: () => expect(page.getByTestId("snap-line")).toBeVisible(),
    },
  );
  await expect.poll(() => places("trk_overlay")).toEqual(["title 2000-4000"]);
  await page.keyboard.down("Alt");
  await drag("title", { x: 5 });
  await page.keyboard.up("Alt");
  await expect.poll(() => places("trk_overlay")).not.toEqual(["title 2000-4000"]);
});

test("a clip dropped above the tracks gets a track of its own", async ({ project }) => {
  const { page, open, saved, drag } = project;
  await open(three(project));
  const tracks = (await saved()).tracks.length;
  const top = (await page.getByText("Markers").boundingBox())!;
  const b = (await project.clip("b").boundingBox())!;
  await drag("b", { x: 0, y: top.y - b.y - b.height * 0.7 + 4 });
  await expect.poll(async () => (await saved()).tracks.length).toBe(tracks + 1);
  const track = (await saved()).tracks.find((t) => t.clips.some((c) => c.id === "b"))!;
  expect(track).toMatchObject({ role: "overlay" });
  expect(track.clips).toHaveLength(1);
  await expect.poll(() => project.places()).toEqual(["a 0-4000", "c 4000-8000"]);
});

test("Escape during a drag leaves everything as it was", async ({ project }) => {
  const { page, open, saved, drag } = project;
  await open(three(project));
  const before = await saved();
  await drag("a", { x: 400 }, { before: () => page.keyboard.press("Escape") });
  await page.waitForTimeout(300);
  expect(await saved()).toEqual(before);
});

test("split, delete with and without closing the gap", async ({ project }) => {
  const { page, open, places } = project;
  await open(three(project));
  await page.keyboard.press("ArrowDown");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("s");
  await expect.poll(async () => (await places()).length).toBe(4);
  expect((await places())[1]).toBe("b 4000-5000");
  await project.clip("b").click();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await places())[0]).toBe("a 0-4000");
  await expect.poll(async () => (await places())[1]).toMatch(/4000-7000$/);
  await project.clip("a").click();
  await page.keyboard.press("Shift+Delete");
  await expect.poll(async () => (await places())[0]).toMatch(/4000-7000$/);
});

test("select several with a rectangle, duplicate, copy, and paste", async ({ project }) => {
  const { page, open, places } = project;
  await open(three(project));
  const title = (await project.clip("title").boundingBox())!;
  const c = (await project.clip("c").boundingBox())!;
  // From the empty part of the overlay track, over both main clips on the left.
  await page.mouse.move(c.x + 20, title.y + 5);
  await page.mouse.down();
  await page.mouse.move(title.x + 10, c.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("[data-clip][aria-selected=true]")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await project.clip("b").click();
  await page.keyboard.press(`${mod}+d`);
  await expect.poll(async () => (await places()).length).toBe(4);
  expect((await places())[3]).toBe("c 12000-16000");
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press("End");
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await places()).at(-1)).toMatch(/16000-20000$/);
});

test("media dragged from the library lands at the nearest cut", async ({ project }) => {
  const { page, open, places, assets } = project;
  await open(three(project));
  const b = (await project.clip("b").boundingBox())!;
  const data = await page.evaluateHandle((assetId) => {
    const transfer = new DataTransfer();
    transfer.setData("application/x-picassio-asset", JSON.stringify({ assetId }));
    return transfer;
  }, assets.still.id);
  const at = { clientX: b.x + 12, clientY: b.y + 20, dataTransfer: data };
  await project.clip("b").dispatchEvent("dragover", at);
  await expect(page.getByTestId("snap-line")).toBeVisible();
  await project.clip("b").dispatchEvent("drop", at);
  await expect.poll(async () => (await places())[1]).toMatch(/4000-8000$/);
  expect(await places()).toHaveLength(4);
});

test("volume, fades, speed, detached sound, and transitions", async ({ project }) => {
  const { page, open, saved } = project;
  await open(three(project));
  const clip = async (id: string) =>
    (await saved()).tracks.flatMap((t) => t.clips).find((c) => c.id === id) as never as Record<
      string,
      unknown
    >;
  await project.clip("b").click();
  const line = project.clip("b").locator("[data-part=gain]");
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 15, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await clip("b")).gainDb).toBeLessThan(-5);

  const fade = (await project.clip("b").locator("[data-part=fade-in]").boundingBox())!;
  await page.mouse.move(fade.x + 5, fade.y + 5);
  await page.mouse.down();
  await page.mouse.move(fade.x + 80, fade.y + 5, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await clip("b")).fadeInMs).toBeGreaterThan(500);

  await project.clip("b").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Detach audio" }).click();
  await expect.poll(async () => (await clip("b")).muted).toBe(true);

  await project.clip("c").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Speed" }).click();
  await page.getByRole("menuitemcheckbox", { name: "2x", exact: true }).click();
  await expect.poll(async () => (await clip("c")).durationMs).toBe(2000);

  await page.locator("[data-cut]").first().click({ force: true });
  await page.getByRole("menuitemcheckbox", { name: "Crossfade" }).click();
  await expect
    .poll(async () => (await clip("b")).transitionIn)
    .toEqual({ type: "crossfade", durationMs: 500 });
});

test("everything works from the keyboard", async ({ project }) => {
  const { page, open, places } = project;
  await open(three(project));
  await page.getByRole("grid", { name: "Tracks" }).focus();
  await expect(project.clip("title")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(project.clip("a")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(project.clip("b")).toBeFocused();
  await page.keyboard.press("g");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => places()).toEqual(["a 0-4000", "c 4000-8000", "b 8000-12000"]);
  await expect(project.clip("b")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("t");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await places())[2]).toBe("b 8000-11667");
});

test("zooming keeps the time under the pointer", async ({ project }) => {
  const { page, open } = project;
  await open(three(project));
  const c = (await project.clip("c").boundingBox())!;
  // Some browsers give the pointer in whole pixels.
  const at = Math.ceil(c.x);
  await page.mouse.move(at, c.y + 10);
  await page.keyboard.down("Control");
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await page.waitForTimeout(200);
  const zoomed = (await project.clip("c").boundingBox())!;
  expect(zoomed.width).toBeGreaterThan(c.width * 3);
  const same = at - ((at - c.x) * zoomed.width) / c.width;
  expect(Math.abs(zoomed.x - same)).toBeLessThan(2);
});

test("pinching in Safari zooms the timeline, not the page", async ({ project }) => {
  await project.open(three(project));
  const c = (await project.clip("c").boundingBox())!;
  const pageKept = await project.clip("c").evaluate((clip, clientX) => {
    const pinch = (type: string, scale: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
      return clip.dispatchEvent(Object.assign(event, { scale }));
    };
    return pinch("gesturestart", 1) || pinch("gesturechange", 1.5) || pinch("gesturechange", 2);
  }, c.x);
  expect(pageKept).toBe(false);
  await expect
    .poll(async () => (await project.clip("c").boundingBox())!.width / c.width)
    .toBeCloseTo(2, 1);
  expect(Math.abs((await project.clip("c").boundingBox())!.x - c.x)).toBeLessThan(2);
});

test("two fingers in Safari zoom once, though it reports them twice", async ({ project }) => {
  await project.open(three(project));
  const c = (await project.clip("c").boundingBox())!;
  const wider = async () => (await project.clip("c").boundingBox())!.width / c.width;
  const send = (events: { type: string; fingers?: number[]; scale?: number }[]) =>
    project.clip("c").evaluate(
      (clip, { events, x }) =>
        events.map(({ type, fingers, scale }) => {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x });
          const touches = fingers?.map((clientX) => ({ clientX: x + clientX }));
          return clip.dispatchEvent(Object.assign(event, touches ? { touches } : { scale }));
        }),
      { events, x: c.x },
    );
  const pageKept = await send([
    { type: "touchstart", fingers: [-50, 50] },
    { type: "gesturestart", scale: 1 },
    { type: "touchmove", fingers: [-75, 75] },
    { type: "gesturechange", scale: 1.5 },
    { type: "touchmove", fingers: [-100, 100] },
    { type: "gesturechange", scale: 2 },
  ]);
  expect(pageKept).not.toContain(true);
  await expect.poll(wider).toBeCloseTo(2, 1);
  await project.page.waitForTimeout(200);
  expect(await wider()).toBeCloseTo(2, 1);

  // With the fingers up, a trackpad on the same tablet zooms again.
  await send([
    { type: "touchend", fingers: [] },
    { type: "gesturestart", scale: 1 },
    { type: "gesturechange", scale: 1.5 },
  ]);
  await expect.poll(wider).toBeCloseTo(3, 1);
});

test("a drag goes on from what someone else changed meanwhile", async ({ project }) => {
  const { page, open, places, drag, elsewhere } = project;
  await open(three(project));
  const second = await pixels(project, "a", 4000, 1000);
  await drag(
    "b",
    { x: -second },
    {
      at: "end",
      before: async () => {
        await elsewhere([{ type: "clip.remove", clipIds: ["a"], ripple: "all" }]);
        await expect(project.clip("a")).toHaveCount(0);
      },
    },
  );
  await expect.poll(() => places()).toEqual(["b 0-3000", "c 3000-7000"]);

  await drag(
    "c",
    { x: -4 * second },
    {
      before: async () => {
        await elsewhere([{ type: "clip.remove", clipIds: ["c"] }]);
        await expect(page.getByText(/^This changed .* so the drag stopped\.$/)).toBeVisible();
      },
    },
  );
  await page.waitForTimeout(300);
  expect(await places()).toEqual(["b 0-3000"]);
});

test("a drag ends when the button was released unseen, and is dropped on leaving", async ({
  project,
}) => {
  const { page, open, places, drag } = project;
  await open(three(project));
  const second = await pixels(project, "a", 4000, 1000);
  const release = () =>
    page.evaluate(() => {
      window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, buttons: 0 }));
    });
  await drag("a", { x: -second }, { at: "end", before: release });
  await expect.poll(async () => (await places())[0]).toBe("a 0-3000");

  await drag(
    "b",
    { x: -second },
    {
      at: "end",
      before: async () => {
        await page.evaluate(() => history.pushState(null, "", "/"));
        await expect(project.clip("b")).toHaveCount(0);
      },
    },
  );
  await page.waitForTimeout(300);
  expect(await places()).toEqual(["a 0-3000", "b 3000-7000", "c 7000-11000"]);
});

test("after a click on a clip, keys still work on the whole timeline", async ({ project }) => {
  const { page, open } = project;
  await open(three(project));
  const now = async () =>
    Number(await page.getByRole("slider", { name: "Playhead" }).getAttribute("aria-valuenow"));
  await project.clip("b").click();
  await expect(project.clip("b")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(now).toBe(33);
  await expect(project.clip("b")).toHaveAttribute("aria-selected", "true");
  // Space belongs to a clip that has focus, and to playing otherwise.
  await expect(project.clip("b")).not.toBeFocused();
});

test("Tab goes into the tracks, and Shift+Tab out of them again", async ({ project }) => {
  const { page, open } = project;
  // A busy computer runs timers late.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    const late = (run: () => void, ms = 0) => later(run, Math.max(ms, 400));
    window.setTimeout = late as typeof setTimeout;
  });
  await open(three(project));
  const inside = () =>
    page.evaluate(() => !!document.activeElement?.closest("[role=grid][aria-label=Tracks]"));
  await page.getByRole("slider", { name: "Playhead" }).focus();
  for (let i = 0; i < 5 && !(await inside()); i++) await page.keyboard.press("Tab");
  await expect(project.clip("title")).toBeFocused();
  let presses = 0;
  while ((await inside()) && presses < 30) {
    await page.keyboard.press("Shift+Tab");
    presses++;
  }
  expect(presses).toBeLessThan(30);
  // And back in.
  for (let i = 0; i < 5 && !(await inside()); i++) await page.keyboard.press("Tab");
  await expect(project.clip("title")).toBeFocused();
});

test("focus moves on when the focused clip is deleted, here or elsewhere", async ({ project }) => {
  const { page, open, elsewhere } = project;
  await open(three(project));
  await page.getByRole("slider", { name: "Playhead" }).focus();
  // "p" leaves gaps open, so that the title over the deleted clip stays.
  for (const key of ["p", "Tab", "ArrowDown", "Space", "Delete"]) await page.keyboard.press(key);
  await expect(project.clip("a")).toHaveCount(0);
  await expect(project.clip("b")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await elsewhere([{ type: "clip.remove", clipIds: ["c"], ripple: "none" }]);
  await expect(project.clip("c")).toHaveCount(0);
  await expect(project.clip("b")).toBeFocused();
  // The last clip of a track hands over to the first clip there is, and the last of all to the grid.
  for (const key of ["ArrowUp", "Space", "Delete"]) await page.keyboard.press(key);
  await expect(project.clip("b")).toBeFocused();
  for (const key of ["Space", "Delete"]) await page.keyboard.press(key);
  await expect(page.getByRole("grid", { name: "Tracks" })).toBeFocused();
});

test("a fade does not hide the name of a clip", async ({ project }) => {
  const { page, open, assets } = project;
  await open([...three(project), { type: "clip.update", clipId: "a", patch: { fadeInMs: 3000 } }]);
  const name = project.clip("a").getByText(assets.counter.name, { exact: true });
  for (const theme of ["dark", "light"]) {
    await page.evaluate((to) => document.documentElement.setAttribute("data-theme", to), theme);
    await expect(name).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
});

test("menu: to the playhead, and fades on a mixed selection", async ({ project }) => {
  const { page, open, places, saved } = project;
  await open(three(project));
  await page.keyboard.press("End");
  await project.clip("a").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move" }).click();
  await page.getByRole("menuitem", { name: "To playhead", exact: true }).click();
  await expect.poll(() => places()).toEqual(["b 0-4000", "c 4000-8000", "a 8000-12000"]);

  await page.keyboard.press(`${mod}+a`);
  await project.clip("a").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Fade in and out" }).click();
  await expect
    .poll(async () =>
      (await saved()).tracks
        .flatMap((t) => t.clips)
        .filter((c) => c.type === "video" && c.fadeInMs === 500 && c.fadeOutMs === 500),
    )
    .toHaveLength(3);
});

test("says how many tracks are out of sight below, and goes there", async ({ project }) => {
  const { page, open } = project;
  await open([
    ...three(project),
    ...[1, 2, 3, 4, 5, 6].map(
      (n): OpInput => ({
        type: "track.add",
        track: { id: `more${n}`, kind: "audio", role: "sfx", name: `Effects ${n}` },
      }),
    ),
  ]);
  const last = page.getByRole("button", { name: "Effects 6", exact: true });
  await expect(last).not.toBeInViewport();
  const more = page.getByRole("button", { name: /^\d more tracks?$/ });
  // With the timeline hidden only its toolbar is left, and nothing lies on it.
  await page.keyboard.press("Shift+T");
  await expect(more).toHaveCount(0);
  await page.keyboard.press("Shift+T");
  await more.click();
  await expect(last).toBeInViewport();
  await expect(more).toHaveCount(0);
});

test("an empty project says what to do, on the main track", async ({ project }) => {
  const { page, open } = project;
  await open([]);
  const hint = page.getByText("Drag media here, then ask for changes in the chat.");
  await expect(page.locator('[data-track="trk_main"]').filter({ has: hint })).toBeVisible();
  await expect(hint).toBeInViewport({ ratio: 1 });
});

test("the ruler and the waveforms follow the theme", async ({ project }) => {
  const { page, open } = project;
  await open(three(project));
  const drawn = () =>
    page
      .getByRole("slider", { name: "Playhead" })
      .locator("canvas")
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const dark = await drawn();
  await page.getByRole("button", { name: "View options" }).click();
  await page.getByRole("menuitem", { name: "Theme" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Light" }).click();
  await expect.poll(drawn).not.toBe(dark);
});

test("arrow keys reach clips that are too far away or too narrow to be drawn", async ({
  project,
}) => {
  const { page, open } = project;
  const text = { type: "text", text: "Title" } as const;
  await open(
    [0, 1_200_000, 1_200_400].map((startMs, i) => ({
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { id: `t${i}`, startMs, durationMs: 400, ...text },
    })),
  );
  // The whole video fits, so each title is less than a pixel wide.
  await expect(project.clip("t0")).toHaveCount(0);
  await page.getByRole("grid", { name: "Tracks" }).focus();
  await expect(project.clip("t0")).toBeFocused();
  for (const id of ["t1", "t2"]) {
    await page.keyboard.press("ArrowRight");
    await expect(project.clip(id)).toBeFocused();
    await expect(project.clip(id)).toBeInViewport();
  }
});

test("pictures stretch during a zoom and are drawn again when it stops", async ({ project }) => {
  const { page, open } = project;
  await open(three(project));
  const canvas = project.clip("b").locator("canvas").first();
  await canvas.waitFor();
  const sizes = () =>
    canvas.evaluate((c: HTMLCanvasElement) => ({
      drawn: c.width / Math.min(devicePixelRatio, 2),
      shown: c.getBoundingClientRect().width,
    }));
  const before = await sizes();
  expect(Math.abs(before.drawn - before.shown)).toBeLessThan(2);

  const b = (await project.clip("b").boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  // Every step looks at the picture two frames later, well before the zoom counts as over.
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { seen });
    const clip = document.querySelector('[data-clip="b"] canvas') as HTMLCanvasElement;
    addEventListener("wheel", () =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => seen.push(clip.getBoundingClientRect().width / clip.width)),
      ),
    );
  });
  await page.keyboard.down("Control");
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await expect
    .poll(() => page.evaluate(() => Math.max(...(window as never as { seen: number[] }).seen)))
    .toBeGreaterThan((before.shown / before.drawn) * 1.1);
  await expect
    .poll(async () => {
      const { drawn, shown } = await sizes();
      return Math.abs(drawn - shown);
    })
    .toBeLessThan(2);
  expect((await sizes()).shown).toBeGreaterThan(before.shown * 1.1);
});

test("a press right after a zoom grabs what is under the pointer", async ({ project }) => {
  const { page, open, saved } = project;
  // A zoom counts as over after 150 ms. On a slow machine the press arrives later, so it lasts longer here.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    const slower = (run: () => void, ms?: number) => later(run, ms === 150 ? 3000 : ms);
    window.setTimeout = slower as typeof setTimeout;
  });
  await open(three(project));
  const find = async (id: string) =>
    (await saved()).tracks.flatMap((t) => t.clips).find((c) => c.id === id)!;
  /** Zooms in on a point, and drags from there after a while that is shorter than a zoom lasts. */
  const zoomAndDrag = async (
    x: number,
    y: number,
    by: { x?: number; y?: number },
    wait: number,
  ) => {
    await page.mouse.move(x, y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -40);
    await page.keyboard.up("Control");
    await page.waitForTimeout(wait);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++)
      await page.mouse.move(x + ((by.x ?? 0) * i) / 6, y + ((by.y ?? 0) * i) / 6);
    await page.mouse.up();
  };

  let lengthMs = 2000;
  for (const wait of [0, 40]) {
    const title = (await project.clip("title").boundingBox())!;
    await zoomAndDrag(title.x + title.width - 2, title.y + 20, { x: -60 }, wait);
    await expect.poll(async () => (await find("title")).durationMs).toBeLessThan(lengthMs);
    const { startMs, durationMs } = await find("title");
    expect(startMs).toBe(1000);
    lengthMs = durationMs;
  }

  // An edge on a cut, in the middle, where the transition button is.
  const a = (await project.clip("a").boundingBox())!;
  await zoomAndDrag(a.x + a.width - 2, a.y + a.height / 2, { x: -60 }, 40);
  await expect.poll(async () => (await find("a")).durationMs).toBeLessThan(4000);
  expect(await project.places()).toHaveLength(3);
  expect((await project.places())[0]).toMatch(/^a 0-/);

  const b = (await project.clip("b").boundingBox())!;
  const line = (await project.clip("b").locator("[data-part=gain]").boundingBox())!;
  await zoomAndDrag(b.x + b.width / 2, line.y + line.height / 2, { y: 10 }, 40);
  await expect
    .poll(async () => (await find("b")) as { gainDb?: number })
    .not.toMatchObject({
      gainDb: 0,
    });
});

test("the focused clip keeps focus while it is out of sight", async ({ project }) => {
  const { page, open } = project;
  await open(
    Array.from({ length: 8 }, (_, i) => ({
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        type: "video",
        id: `v${i}`,
        assetId: project.assets.counter.id,
        startMs: i * 4000,
        durationMs: 4000,
      },
    })),
  );
  await page.getByRole("grid", { name: "Tracks" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(project.clip("v1")).toBeFocused();
  await page.keyboard.press("End");
  for (let i = 0; i < 6; i++) await page.keyboard.press("=");
  await expect(project.clip("v1")).not.toBeInViewport();
  await expect(project.clip("v1")).toBeFocused();
  // Once the zoom is over too, and on to a clip that was not drawn.
  await page.waitForTimeout(300);
  await expect(project.clip("v1")).toBeFocused();
  // Another window comes to the front: the browser says the clip lost focus, but it is still active.
  await project.clip("v1").dispatchEvent("focusout");
  await expect(project.clip("v1")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(project.clip("v2")).toBeFocused();
  await expect(project.clip("v2")).toBeInViewport();
});

test("empty places: under the tracks, between clips, and with a right-click", async ({
  project,
}) => {
  const { page, open, places } = project;
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(three(project));
  const chosen = page.locator('[data-clip][aria-selected="true"]');
  const last = (await page.getByRole("row", { name: "Music" }).boundingBox())!;
  const b = (await project.clip("b").boundingBox())!;
  const under = last.y + last.height + 6;

  await project.clip("a").click();
  await page.mouse.click(b.x + 20, under);
  await expect(chosen).toHaveCount(0);
  await page.mouse.move(b.x + 20, under);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 20, b.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(chosen).toHaveCount(2);

  await project.clip("b").click();
  await page.keyboard.press("Shift+Delete");
  await expect.poll(() => places()).toEqual(["a 0-4000", "c 8000-12000"]);
  await page.mouse.click(b.x + b.width / 2, b.y + 30);
  await page.keyboard.press("Delete");
  await expect.poll(() => places()).toEqual(["a 0-4000", "c 4000-8000"]);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => places()).toEqual(["a 0-4000", "c 8000-12000"]);
  // The server has it a moment before the screen.
  const c = project.clip("c");
  await expect.poll(async () => (await c.boundingBox())!.x).toBeGreaterThan(b.x + b.width - 1);
  await page.mouse.click(b.x + b.width / 2, b.y + 30, { button: "right" });
  await page.getByRole("menuitem", { name: "Close this gap" }).click();
  await expect.poll(() => places()).toEqual(["a 0-4000", "c 4000-8000"]);
});

test("a new track, and a locked one says why nothing moves", async ({ project }) => {
  const { page, open, saved, places, drag } = project;
  await open(three(project));
  await page.getByRole("button", { name: "Add track" }).click();
  await page.getByRole("menuitem", { name: "Sound effects" }).click();
  await expect(page.getByRole("row", { name: "Effects" })).toBeInViewport();
  await expect.poll(async () => (await saved()).tracks.at(-1)!.role).toBe("sfx");

  await page.getByRole("button", { name: "Lock Overlay" }).click();
  await drag("title", { x: 100 });
  // Shown, and read out.
  const why = page.getByText("Overlay is locked. Unlock it to change its clips.");
  await expect(why.first()).toBeVisible();
  expect(await places("trk_overlay")).toEqual(["title 1000-3000"]);
});

test("a clip too narrow for handles is moved, never trimmed", async ({ project }) => {
  const { page, open, places, drag } = project;
  await open([
    ...three(project),
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id: "far", text: "Far", startMs: 200_000, durationMs: 1000 },
    },
  ]);
  const { width } = (await project.clip("title").boundingBox())!;
  expect(width).toBeLessThan(16);
  await drag("title", { x: 60 }, { at: "end" });
  await expect.poll(async () => (await places("trk_overlay"))[0]).not.toBe("title 1000-3000");
  const [, start, end] = /title (\d+)-(\d+)/.exec((await places("trk_overlay"))[0]!)!;
  expect(+end! - +start!).toBe(2000);
  await page.keyboard.press("Shift+a");
  await expect(page.locator('[data-clip][aria-selected="true"]')).toHaveCount(2);
});

test("keys nudge what is selected by exactly one frame", async ({ project }) => {
  const { page, open, places } = project;
  await open(three(project));
  await project.clip("title").click();
  for (let i = 0; i < 4; i++) await page.keyboard.press(".");
  await page.keyboard.press(",");
  await expect.poll(() => places("trk_overlay")).toEqual(["title 1100-3100"]);

  // Main clips stay together, so a frame could only swap them.
  await project.clip("a").click();
  await page.keyboard.press(".");
  await expect(page.getByText(/^These clips stay together/).first()).toBeVisible();
  expect(await places()).toEqual(["a 0-4000", "b 4000-8000", "c 8000-12000"]);
});

test.describe("with a finger", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "only Chromium lets a test move a finger",
  );
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  test("scroll, select, move, trim, and pinch", async ({ project }) => {
    const { page, open, places, clip } = project;
    await open(three(project));
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: number[][]) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x: x!, y: y!, id })),
      });
    const slide = async (x: number, y: number, by: number) => {
      await touch("touchStart", [x, y]);
      for (let i = 1; i <= 10; i++) {
        await touch("touchMove", [x + (by * i) / 10, y]);
        await page.waitForTimeout(16);
      }
      await touch("touchEnd");
    };
    const middle = async (id: string) => {
      const box = (await clip(id).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2, box] as const;
    };
    const timeline = page.getByRole("grid", { name: "Tracks" }).locator("xpath=../..");
    const scrolled = () => timeline.evaluate((e) => e.scrollLeft);

    const wide = (await clip("b").boundingBox())!.width;
    await touch("touchStart", [600, 600], [680, 600]);
    for (let i = 1; i <= 8; i++) {
      await touch("touchMove", [600 - i * 6, 600], [680 + i * 6, 600]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
    await expect
      .poll(async () => (await clip("b").boundingBox())!.width)
      .toBeGreaterThan(wide * 1.8);
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);

    await timeline.evaluate((e) => e.scrollTo({ left: 0 }));
    await page.waitForTimeout(300);
    const [x, y] = await middle("title");
    await slide(x, y, -100);
    await expect.poll(scrolled).toBeGreaterThan(40);
    expect(await places("trk_overlay")).toEqual(["title 1000-3000"]);
    await expect(clip("title")).toHaveAttribute("aria-selected", "false");

    await timeline.evaluate((e) => e.scrollTo({ left: 0 }));
    await page.waitForTimeout(300);
    const empty = page.getByRole("row", { name: "Music" }).locator("[data-part=lane]");
    await slide(600, (await empty.boundingBox())!.y + 10, -100);
    await expect.poll(scrolled, "an empty track scrolls too").toBeGreaterThan(40);

    await timeline.evaluate((e) => e.scrollTo({ left: 0 }));
    await page.waitForTimeout(300);
    await page.touchscreen.tap(x, y);
    await expect(clip("title")).toHaveAttribute("aria-selected", "true");
    await slide(x, y, 60);
    await expect.poll(() => places("trk_overlay")).not.toEqual(["title 1000-3000"]);
    const start = async () => Number(/ (\d+)-/.exec((await places("trk_overlay"))[0]!)![1]);
    const moved = await start();
    expect(moved).toBeGreaterThan(1000);
    const [, , box] = await middle("title");
    await slide(box.x + box.width - 5, y, -40);
    await expect.poll(() => places("trk_overlay")).not.toEqual([`title ${moved}-${moved + 2000}`]);
    expect(await start()).toBe(moved);
  });
});

test("the menu of a clip out of sight opens at the clip, and gives the focus back", async ({
  project,
}) => {
  const { page, open, elsewhere } = project;
  const text = (id: string, startMs: number, durationMs: number) => ({
    type: "clip.add" as const,
    trackId: "trk_overlay",
    clip: { type: "text" as const, id, text: id, startMs, durationMs },
  });
  await open([text("short", 0, 1000), text("long", 1000, 60_000)]);
  const menu = page.getByRole("menu");
  await page.getByRole("grid", { name: "Tracks" }).focus();
  await expect(project.clip("short")).toBeFocused();
  for (let i = 0; i < 8; i++) await page.keyboard.press("=");
  await page.waitForTimeout(300);
  const names = (await page.getByRole("rowheader").first().boundingBox())!;
  for (const id of ["short", "long"]) {
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    await expect(project.clip("short")).not.toBeInViewport();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(project.clip(id)).toBeInViewport();
    expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(names.x + names.width);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(project.clip(id)).toBeFocused();
    if (id === "short") await page.keyboard.press("ArrowRight");
  }

  // Deleting the clip later leaves other menus alone.
  await page.getByRole("button", { name: "View options" }).press("Enter");
  await expect(menu).toBeVisible();
  await elsewhere([{ type: "clip.remove", clipIds: ["long"] }]);
  await expect(project.clip("long")).toHaveCount(0);
  await page.waitForTimeout(100);
  await expect(menu).toBeVisible();
});

test("a comment is written at the playhead, shown by a pin, marked as done, and deleted", async ({
  project,
}) => {
  const { page, open, saved } = project;
  await open(three(project));
  const before = await saved();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("c");
  const field = page.getByRole("textbox", { name: "New comment at 0:04.00" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Shorter, please");
  // Closing it by accident loses nothing.
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  const add = timeline.getByRole("button", { name: "Add comment" });
  await add.click();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await field.click();
  await expect(field).toHaveValue("Shorter, please");
  await page.keyboard.press(`${mod}+Enter`);
  await expect(field).toBeHidden();
  const told = page.locator("[data-told]");
  await expect(told).toHaveText("Comment added");

  await page.keyboard.press("End");
  await page.reload();
  await timeline.getByRole("button", { name: "Comment at 0:04.00: Shorter, please" }).click();
  const popover = page.getByRole("dialog", { name: "Comments at 0:04.00" });
  await popover.getByRole("button", { name: "Mark as done" }).click();
  await expect(
    timeline.getByRole("button", { name: "Comment at 0:04.00, done: Shorter, please" }),
  ).toBeVisible();
  const pins = timeline.getByRole("button", { name: /^Comment at/ });
  await popover.getByRole("button", { name: "Delete" }).click();
  await expect(told).toHaveText("Press again to delete for good");
  await expect(pins).toBeVisible();
  await popover.getByRole("button", { name: "Delete for good" }).click();
  await expect(pins).toBeHidden();
  await expect(told).toHaveText("Comment deleted");

  // Three at one moment share a pin. Deleting one leaves the others open.
  for (const text of ["Louder", "Slower", "Faster"]) {
    await page.keyboard.press("c");
    await field.fill(text);
    await page.keyboard.press(`${mod}+Enter`);
    await expect(field).toBeHidden();
  }
  await timeline.getByRole("button", { name: "3 comments at 0:04.00" }).click();
  const first = popover.getByRole("listitem").filter({ hasText: "Louder" });
  await first.getByRole("button", { name: "Delete" }).click();
  await first.getByRole("button", { name: "Delete for good" }).click();
  await expect(first).toBeHidden();
  await expect(popover).toContainText("Slower");
  // With the keyboard, the focus stays near what is gone: in the popover, then on the timeline.
  const deleteByKey = async (text: string) => {
    const comment = popover.getByRole("listitem").filter({ hasText: text });
    await comment.getByRole("button", { name: "Delete" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(comment).toBeHidden();
  };
  await deleteByKey("Faster");
  await expect(popover).toBeFocused();
  await deleteByKey("Slower");
  await expect(popover).toBeHidden();
  await expect(timeline).toBeFocused();
  // Not one edit of the project.
  expect(await saved()).toEqual(before);
});
