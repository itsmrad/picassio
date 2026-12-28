import { basename, join } from "node:path";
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
  const nobody = reframe.getByText(/^We found nobody in this clip/);
  await expect(nobody).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(canvas).toEqual([1920, 1080]);
  await expect(nobody).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(nobody).toBeVisible();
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
  await page.unrouteAll({ behavior: "wait" });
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
  // Safari on a Mac gives a clicked button no focus.
  await page.getByRole("button", { name: "Cut 2 parts" }).press("Enter");
  const length = async () => (await clips()).reduce((sum, c) => sum + c.durationMs, 0);
  await expect.poll(length).toBeLessThan(6000);
  await expect(page.getByRole("button", { name: "Choose parts" })).toBeFocused();
  // "Um" is still there, at the start.
  expect((await clips())[0]).toMatchObject({ startMs: 0, inMs: 0 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(length).toBe(7000);
});

const buzz = [1, 2, 3, 4, 5, 6, 8, 10, 13, 17, 21]
  .map((n) => `sin(${n}*(2*PI*130*t+6*sin(2*PI*0.7*t)))/${n}`)
  .join("+");
/** A buzz at a changing pitch, in syllables, which passes for a voice. */
const VOICE = `aevalsrc='0.12*(${buzz})*max(0,sin(2*PI*2*t))':s=48000:d=4`;

test("a voice is cleaned, and the original comes back", async ({ page, project }) => {
  test.slow(); // It really cleans the sound.
  const picture = "testsrc2=s=320x180:r=15:d=4";
  const files = [media("memo.mp4", picture, VOICE), media("beep.mp4", picture, "sine=440:d=4")];
  const clips = async () => (await project.doc()).tracks[0]!.clips as ClipOf<"video">[];
  for (const [i, file] of files.entries()) {
    await upload(page, file);
    await page.getByRole("button", { name: `Add ${basename(file)} to the timeline` }).dblclick();
    await expect.poll(async () => (await clips()).length).toBe(i + 1);
  }
  const [memo, beep] = (await clips()) as [ClipOf<"video">, ClipOf<"video">];
  const playing = async () => (await clips()).map((clip) => clip.assetId);
  const select = (id: string) => page.locator(`[data-clip="${id}"]`).click();

  await page.getByRole("tab", { name: "Inspect" }).click();
  await select(memo.id);
  const row = page.getByRole("region", { name: "Clean voice" });
  await row.getByRole("button", { name: "Clean", exact: true }).press("Enter");
  await expect(page.getByText("Cleaned the voice in 1 clip.").first()).toBeVisible({
    timeout: 60_000,
  });
  const original = row.getByRole("button", { name: "Use original" });
  await expect(original).toBeVisible();
  const cleaned = await playing();
  expect(cleaned[0]).not.toBe(memo.assetId);
  expect(cleaned[1]).toBe(beep.assetId);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(playing).toEqual([memo.assetId, beep.assetId]);

  // Again, and quick, because the cleaned copy is stored.
  await row.getByRole("button", { name: "Clean", exact: true }).click();
  await expect.poll(playing, { timeout: 20_000 }).toEqual(cleaned);
  await original.click();
  await expect.poll(playing, { timeout: 20_000 }).toEqual([memo.assetId, beep.assetId]);

  // A problem is shown only at the clip that has it.
  await select(beep.id);
  await row.getByRole("button", { name: "Clean", exact: true }).click();
  const problem = row.getByText("No voice was found in this recording.");
  await expect(problem).toBeVisible({ timeout: 30_000 });
  await select(memo.id);
  await expect(row.getByRole("button", { name: "Clean", exact: true })).toBeEnabled();
  await expect(problem).toBeHidden();
});

test("the background of a person goes, and comes back", async ({ page, project }) => {
  test.slow(); // It really looks for people in the picture.
  const painting = join(import.meta.dirname, "../../server/test/fixtures/painting.jpg");
  const files = [
    media("person.mp4", `movie=${painting},loop=-1:1,fps=10,scale=240:358,trim=duration=2`),
    media("empty.mp4", "testsrc2=s=320x180:r=10:d=2"),
  ];
  const clips = async () => (await project.doc()).tracks[0]!.clips as ClipOf<"video">[];
  for (const [i, file] of files.entries()) {
    await upload(page, file);
    await page.getByRole("button", { name: `Add ${basename(file)} to the timeline` }).dblclick();
    await expect.poll(async () => (await clips()).length).toBe(i + 1);
  }
  const [person, empty] = (await clips()) as [ClipOf<"video">, ClipOf<"video">];
  await project.edit({ type: "project.update", canvas: { background: "#00ff00" } });
  const playing = async () => (await clips())[0]!.assetId;
  /** In the picture: a corner of the painting, and the face in the middle of it. */
  const colours = () =>
    page.locator("canvas[data-testid=picture]").evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const top = (height - (width * 358) / 240) / 2;
      const isGreen = (x: number, y: number) => {
        const [r, g, b] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
        return g! > 200 && r! < 60 && b! < 60;
      };
      return [isGreen(width * 0.05, top + width * 0.05), isGreen(width / 2, height / 2)];
    });

  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.locator(`[data-clip="${person.id}"]`).click();
  await page.keyboard.press("Home");
  await expect.poll(colours).toEqual([false, false]);
  const row = page.getByRole("region", { name: "Remove background" });
  const remove = row.getByRole("button", { name: "Remove", exact: true });
  await remove.click();
  await expect(row.getByRole("progressbar")).toBeVisible();
  await row.getByRole("button", { name: "Cancel Remove background" }).click();
  await expect(remove).toBeVisible();
  expect(await playing()).toBe(person.assetId);

  await remove.click();
  const original = row.getByRole("button", { name: "Use original" });
  await expect(original).toBeVisible({ timeout: 60_000 });
  await expect.poll(colours, { timeout: 20_000 }).toEqual([true, false]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(playing).toBe(person.assetId);
  await expect.poll(colours).toEqual([false, false]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await original.click();
  await expect.poll(playing, { timeout: 20_000 }).toBe(person.assetId);

  await page.locator(`[data-clip="${empty.id}"]`).click();
  await remove.click();
  await expect(row.getByText("We found nobody in this clip, so it stays as it is.")).toBeVisible({
    timeout: 60_000,
  });
});
