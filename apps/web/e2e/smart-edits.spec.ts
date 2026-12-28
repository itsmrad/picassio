import { basename } from "node:path";
import type { ClipOf } from "@picassio/core";
import { expect, media, test, upload } from "./setup.ts";

test("reframe shows its progress, can be cancelled, and is one step to undo", async ({
  page,
  project,
}) => {
  test.slow(); // It really looks for people in the picture.
  const canvas = async () => {
    const { width, height } = (await project.doc()).canvas;
    return [width, height];
  };
  const video = media("walk.mp4", "testsrc2=s=320x180:r=15:d=12");
  await upload(page, video);
  await page.getByRole("button", { name: `Add ${basename(video)} to the timeline` }).dblclick();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.locator("[data-clip]").click();

  const reframe = page.getByRole("region", { name: "Reframe" });
  // Pictures without sound have nothing to say.
  await expect(page.getByRole("region", { name: "Cut pauses and filler words" })).toBeHidden();
  await reframe.getByRole("button", { name: "Reframe" }).click();
  await expect(reframe.getByRole("progressbar")).toBeVisible();
  await expect(reframe.getByText(/, \d+%\. You can go on editing\.$/)).toBeVisible();
  // It stays in view when nothing is selected.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Format" })).toBeVisible();
  await reframe.getByRole("button", { name: "Cancel Reframe" }).click();
  await expect(reframe).toBeHidden();
  await page.locator("[data-clip]").click();
  await expect(reframe.getByRole("combobox", { name: "New shape" })).toBeVisible();
  // The canceled button is long gone, so nothing takes the focus now.
  await expect(reframe.getByRole("button", { name: "Reframe" })).not.toBeFocused();
  expect(await canvas()).toEqual([1920, 1080]);

  await reframe.getByRole("combobox", { name: "New shape" }).click();
  await page.getByRole("option", { name: "Square 1:1" }).click();
  await reframe.getByRole("button", { name: "Reframe" }).press("Enter");
  await expect(reframe.getByRole("button", { name: "Cancel Reframe" })).toBeFocused();
  // The message goes away again, so wait for it from now on, and for the project itself.
  await Promise.all([
    expect(page.getByText("Reframed 1 clip to 1:1.").first()).toBeVisible({ timeout: 60_000 }),
    expect.poll(canvas, { timeout: 60_000 }).toEqual([1080, 1080]),
  ]);
  await expect(reframe.getByRole("combobox", { name: "New shape" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(canvas).toEqual([1920, 1080]);

  // Again, and quick, because what was seen is stored. A list of jobs from before arrives last.
  await page.route(/\/jobs\?type=smart\.reframe/, async (route) => {
    const response = await route.fetch();
    await new Promise((done) => setTimeout(done, 1500));
    await route.fulfill({ response });
  });
  await page.reload();
  await page.locator("[data-clip]").click();
  await reframe.getByRole("button", { name: "Reframe" }).click();
  await expect.poll(canvas, { timeout: 30_000 }).toEqual([1080, 1920]);
  await expect(reframe.getByRole("combobox", { name: "New shape" })).toBeVisible();
  await expect(reframe.getByRole("button", { name: "Cancel Reframe" })).toBeHidden();
});

const SAID = "Um today we make coffee. Water goes in slowly.".split(" ").map((text, i) => ({
  text,
  startMs: 500 + i * 400 + (i > 4 ? 1500 : 0),
  endMs: 800 + i * 400 + (i > 4 ? 1500 : 0),
}));

test("pauses are listed before they are cut, and one can be kept", async ({ page, project }) => {
  // Listening to a file costs money, so only its answer is made up here.
  let said: typeof SAID | null = null;
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const response = await route.fetch();
    const transcript = said && { language: "en", words: said };
    await route.fulfill({ json: { ...(await response.json()), transcript } });
  });
  const talk = media("talk.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  const clips = async () =>
    (await project.doc()).tracks.find((t) => t.role === "voice")?.clips as ClipOf<"audio">[];
  await expect.poll(async () => (await clips())?.length).toBe(1);

  const fromMenu = async () => {
    await page.locator("[data-clip]").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Smart edits" }).click();
    // A sound has no picture to reframe.
    await expect(page.getByRole("menuitem", { name: "Reframe" })).toBeHidden();
    await page.getByRole("menuitem", { name: "Cut pauses and filler words" }).click();
  };
  await fromMenu();
  await expect(page.getByText("Needs a transcript first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to Captions" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Captions" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  said = SAID;
  await page.reload();
  // Also from a hidden panel.
  await page.locator("[data-clip]").first().click();
  await page.keyboard.press("ControlOrMeta+i");
  await expect(page.getByRole("tab", { name: "Captions" })).not.toBeInViewport();
  await fromMenu();
  await expect(page.getByRole("button", { name: "Choose parts" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Clip", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Cut pauses and filler words" })).toBeVisible();

  const parts = page.getByRole("list", { name: "Parts to cut" }).getByRole("listitem");
  await expect(parts).toHaveCount(3);
  const um = page.getByRole("checkbox", { name: /Cut "Um"/ });
  await um.click();
  // Someone moves the clip and locks it in another window.
  const { id: trackId } = (await project.doc()).tracks.find((t) => t.role === "voice")!;
  const [{ id: clipId }] = (await clips()) as [ClipOf<"audio">];
  await project.edit({ type: "clip.move", moves: [{ clipId, trackId, startMs: 1000 }] });
  await expect(parts.first()).toContainText("0:01");
  await expect(um).not.toBeChecked();
  const lock = (locked: boolean) =>
    project.edit({ type: "track.update", trackId, patch: { locked } });
  await lock(true);
  await expect(page.getByText(/is locked\. Unlock it in the timeline, then cut\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cut 2 parts" })).toBeDisabled();
  await lock(false);
  await project.edit({ type: "clip.move", moves: [{ clipId, trackId, startMs: 0 }] });
  await expect(page.getByText(/^\d\.\d s shorter$/)).toBeVisible();
  await page.getByRole("button", { name: "Cut 2 parts" }).click();
  const length = async () => (await clips()).reduce((sum, c) => sum + c.durationMs, 0);
  await expect.poll(length).toBeLessThan(6000);
  await expect(page.getByRole("button", { name: "Choose parts" })).toBeFocused();
  // "Um" is still there, at the start.
  expect((await clips())[0]).toMatchObject({ startMs: 0, inMs: 0 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(length).toBe(7000);
});
