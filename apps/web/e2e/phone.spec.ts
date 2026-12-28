import type { ClipOf } from "@picassio/core";
import { expect, media, test, upload } from "./setup.ts";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
test.skip(({ browserName }) => browserName === "firefox", "Firefox cannot act as a phone");

const FINGER_PX = 44;

test("on a phone a clip is cut, trimmed, and moved with a finger", async ({
  page,
  project,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test move a finger");
  test.setTimeout(60_000);
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: number[]) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.length ? [{ x: at[0]!, y: at[1]! }] : [],
    });
  const slide = async (x: number, y: number, by: number) => {
    await touch("touchStart", x, y);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", x + (by * i) / 10, y);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
  };
  const main = async () =>
    (await project.doc()).tracks.find((t) => t.role === "main")!.clips as ClipOf<"video">[];
  const clip = (id: string) => page.locator(`[data-clip="${id}"]`);
  const boxOf = async (id: string) => (await clip(id).boundingBox())!;

  await upload(page, media("beach.mp4", "testsrc2=s=320x180:r=30:d=12", "sine=440:d=12"));
  await page.getByLabel("Add to timeline", { exact: true }).tap({ timeout: 30_000 });
  await expect.poll(async () => (await main()).length).toBe(1);
  const [whole] = await main();
  await page.getByRole("tab", { name: "Timeline" }).tap();

  // All of the video, and every button, is on the screen.
  const box = await boxOf(whole!.id);
  expect(box.x).toBeGreaterThan(70);
  expect(box.width).toBeGreaterThan(280);
  expect(box.x + box.width).toBeLessThan(390);
  const tools = page.getByRole("toolbar", { name: "Timeline" });
  expect(await tools.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  for (const button of [
    ...(await tools.getByRole("button").all()),
    page.getByRole("button", { name: "Add track" }),
    ...(await page.getByRole("rowheader").getByRole("button").all()),
  ]) {
    if (!(await button.isVisible())) continue;
    const { width, height } = (await button.boundingBox())!;
    expect(Math.min(width, height), await button.innerText()).toBeGreaterThanOrEqual(FINGER_PX);
  }

  // Its lower half is over the row of markers.
  const adding = page.getByRole("button", { name: "Add track" });
  await adding.tap({ position: { x: 20, y: 38 } });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();

  // Just below the ruler, where a finger that aims at it may land.
  const ruler = (await page.getByRole("slider", { name: "Playhead" }).boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, ruler.y + ruler.height + 12);
  await page.getByRole("button", { name: "Split at playhead" }).tap();
  await expect.poll(async () => (await main()).length).toBe(2);
  const [first, second] = await main();
  expect(Math.abs(first!.durationMs - second!.durationMs)).toBeLessThan(400);

  // A fingertip away from the end is still the end.
  await clip(first!.id).tap();
  await expect(clip(first!.id)).toHaveAttribute("aria-selected", "true");
  const half = await boxOf(first!.id);
  const y = half.y + half.height / 2;
  await slide(half.x + half.width - FINGER_PX + 4, y, -30);
  await expect.poll(async () => (await main())[0]!.durationMs).toBeLessThan(5500);
  expect((await main()).map((c) => c.id)).toEqual([first!.id, second!.id]);

  // Held in the middle it moves, and its volume stays.
  const short = await boxOf(first!.id);
  await slide(short.x + short.width / 2, y, 170);
  await expect.poll(async () => (await main()).map((c) => c.id)).toEqual([second!.id, first!.id]);
  expect((await main()).map((c) => c.gainDb)).toEqual([0, 0]);
});

test("on a phone a moment is found, split, and deleted from any tab", async ({ page, project }) => {
  await project.edit(
    ...["a", "b"].map((id, i) => ({
      type: "clip.add" as const,
      trackId: "trk_main",
      clip: { type: "text" as const, id, text: id, startMs: i * 4000, durationMs: 4000 },
    })),
  );
  const main = async () =>
    (await project.doc()).tracks.find((t) => t.role === "main")!.clips.map((c) => c.durationMs);
  const edit = page.getByRole("toolbar", { name: "Edit" });
  const moment = edit.getByRole("slider", { name: "Moment" });
  await expect(moment).toHaveAttribute("aria-valuemax", "8000");
  await page.getByRole("tab", { name: "Chat" }).tap();

  for (const button of await edit.getByRole("button").all()) {
    const { width, height } = (await button.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(FINGER_PX);
  }
  const bar = (await moment.locator("xpath=../..").boundingBox())!;
  expect(bar.height).toBeGreaterThanOrEqual(FINGER_PX);
  await page.touchscreen.tap(bar.x + bar.width * 0.25, bar.y + bar.height / 2);
  await expect(page.getByTestId("time")).toHaveText(/^0:0[12]\./);
  await edit.getByRole("button", { name: "Split at playhead" }).tap();
  await expect.poll(main).toHaveLength(3);

  await page.getByRole("tab", { name: "Timeline" }).tap();
  await page.locator('[data-clip="b"]').tap();
  await page.getByRole("tab", { name: "Library" }).tap();
  await edit.getByRole("button", { name: "Delete" }).tap();
  await expect.poll(main).toHaveLength(2);

  await edit.getByRole("button", { name: "Add text at playhead" }).tap();
  await expect(page.getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
});

test("on a phone the timeline opens at a moment found from another tab", async ({
  page,
  project,
}) => {
  await project.edit({
    type: "clip.add",
    trackId: "trk_main",
    clip: { type: "text", id: "a", text: "a", startMs: 0, durationMs: 8000 },
  });
  await page.getByRole("tab", { name: "Timeline" }).tap();
  await expect(page.locator('[data-clip="a"]')).toBeVisible();
  const before = (await page.locator('[data-clip="a"]').boundingBox())!.width;
  for (let i = 0; i < 5; i++) await page.keyboard.press("=");
  await expect
    .poll(async () => (await page.locator('[data-clip="a"]').boundingBox())!.width)
    .toBeGreaterThan(before * 2);
  const playhead = page.getByTestId("playhead");
  await expect(playhead).toBeInViewport();

  await page.getByRole("tab", { name: "Chat" }).tap();
  const moment = page.getByRole("toolbar", { name: "Edit" }).getByRole("slider");
  const bar = (await moment.locator("xpath=../..").boundingBox())!;
  await page.touchscreen.tap(bar.x + bar.width * 0.9, bar.y + bar.height / 2);
  await expect(page.getByTestId("time")).toHaveText(/^0:0[67]\./);
  await page.getByRole("tab", { name: "Timeline" }).tap();
  await expect(playhead).toBeInViewport();
});
