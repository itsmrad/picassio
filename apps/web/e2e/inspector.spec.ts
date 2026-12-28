import { basename } from "node:path";
import type { ClipOf, OpInput } from "@picassio/core";
import { choose, expect, media, test, upload } from "./setup.ts";

test("controls change the selected clip, and one drag is one saved edit", async ({
  page,
  project,
}) => {
  const video = media("clip.mp4", "testsrc2=s=320x180:r=30:d=4", "sine=440:d=4");
  await upload(page, video);
  const card = page.getByRole("button", { name: `Add ${basename(video)} to the timeline` });
  await card.dblclick();
  await card.press("Enter");
  const clips = async () => (await project.doc()).tracks[0]!.clips as ClipOf<"video">[];
  await expect.poll(async () => (await clips()).map((c) => c.startMs)).toEqual([0, 4000]);

  await page.getByRole("tab", { name: "Inspect" }).click();
  const commits: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/commits")) commits.push(r.postDataJSON().label);
  });
  for (const control of [
    page.getByRole("slider", { name: "Scale" }),
    page.getByRole("spinbutton", { name: "Horizontal position" }),
  ]) {
    const box = (await control.boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 5, { steps: 8 });
    await page.mouse.up();
  }
  const speed = page.getByRole("spinbutton", { name: "Speed, exact" });
  await speed.fill("200");
  await speed.press("Enter");
  await expect.poll(() => commits).toEqual(["Resize", "Move", "Change speed"]);
  await expect
    .poll(async () => {
      const [changed, other] = [...(await clips())].reverse();
      const { scale, x } = changed!.transform;
      return [scale > 1, x > 0.5, changed!.durationMs, other!.transform.scale];
    })
    .toEqual([true, true, 2000, 1]);

  const reset = page.getByRole("region", { name: "Frame" }).getByRole("button", { name: "Reset" });
  await reset.click();
  await expect(reset).toBeHidden();
  await expect.poll(async () => (await clips())[1]!.transform.scale).toBe(1);
});

test("the heading names the file, and the panel does not jump with the selection", async ({
  page,
  project,
}) => {
  await upload(page, media("beach.mp4", "testsrc2=s=320x180:r=30:d=2", "sine=440:d=2"));
  const card = page.getByRole("button", { name: /^Add .*beach\.mp4 to the timeline$/ });
  await card.dblclick();
  await card.press("Enter");
  const clips = async () => (await project.doc()).tracks[0]!.clips;
  await expect.poll(async () => (await clips()).length).toBe(2);
  await page.getByRole("tab", { name: "Inspect" }).click();
  const top = async () =>
    (await page.getByRole("tabpanel").getByRole("region").first().boundingBox())!.y;
  const name = page.getByRole("textbox", { name: "Clip name" });

  // Nothing is selected in a project that was just opened.
  await page.reload();
  await expect(page.locator("[data-clip]")).toHaveCount(2);
  await expect(name).toHaveCount(0);
  const none = await top();
  await page.locator("[data-clip]").first().click();
  await expect(name).toHaveAttribute("placeholder", /beach\.mp4$/);
  expect(await top()).toBe(none);
});

test("project settings are saved", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: "Vertical 9:16" }).click();
  await page.getByRole("checkbox", { name: "Lower music while someone speaks" }).click();
  await expect
    .poll(async () => {
      const { canvas, audio } = await project.doc();
      return [canvas.width, canvas.height, audio.ducking.enabled];
    })
    .toEqual([1080, 1920, false]);
});

const TITLES = "titles";
const title = (id: string, startMs: number, more = {}): OpInput => ({
  type: "clip.add",
  trackId: TITLES,
  clip: { type: "text", id, startMs, durationMs: 2000, text: id, ...more },
});
const titles: OpInput = {
  type: "track.add",
  track: { id: TITLES, kind: "visual", role: "overlay", name: "Titles" },
};

test("a clip deleted by someone else while its text is typed leaves the panel up to date", async ({
  page,
  project,
}) => {
  await project.edit(titles, title("Hello", 0));
  await page.getByRole("tab", { name: "Inspect" }).click();
  await choose(page, "Hello");
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Hello there");
  await project.edit({ type: "clip.remove", clipIds: ["Hello"] });
  await expect(page.getByText("Nothing on the timeline yet")).toBeVisible();
  await project.edit(title("Later", 3000));
  await expect(page.getByText("0:05 long")).toBeVisible();
});

test("one press sets mixed clips the same, and key presses make one edit", async ({
  page,
  project,
}) => {
  await project.edit(titles, title("One", 0, { style: { italic: true } }), title("Two", 2000));
  await page.getByRole("tab", { name: "Inspect" }).click();
  await choose(page, "One", "Two");
  await page.getByRole("button", { name: "Italic" }).click();
  const clips = async () => (await project.doc()).tracks.at(-1)!.clips as ClipOf<"text">[];
  await expect.poll(async () => (await clips()).map((c) => c.style.italic)).toEqual([true, true]);

  await choose(page, "One");
  const commits: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/commits")) commits.push(r.postDataJSON().label);
  });
  const x = page.getByRole("spinbutton", { name: "Horizontal position" });
  await x.focus();
  for (let i = 0; i < 10; i++) await x.press("ArrowUp");
  await expect(x).toHaveValue("10");
  // Far outside the canvas: it stops at the farthest place instead of being refused.
  const y = page.getByRole("spinbutton", { name: "Vertical position" });
  await y.fill("99999");
  await y.press("Enter");
  await expect.poll(async () => (await clips())[0]!.transform.y).toBe(3);
  // The next clip is in the way.
  const start = page.getByRole("spinbutton", { name: "Start" });
  await expect(start).toBeDisabled();
  expect(commits).toEqual(["Move", "Move"]);
});

test("undo right after a key press takes back that press, not the edit before it", async ({
  page,
  project,
}) => {
  await project.edit(titles, title("One", 0), {
    type: "clip.add",
    trackId: "trk_captions",
    clip: {
      type: "caption",
      id: "cue",
      startMs: 0,
      durationMs: 900,
      words: [{ text: "Hi", startMs: 0, endMs: 900 }],
    },
  });
  const clip = async () => (await project.doc()).tracks.at(-1)!.clips[0] as ClipOf<"text">;
  await page.getByRole("tab", { name: "Inspect" }).click();
  await choose(page, "One", "cue");
  await expect(page.getByText("These kinds have no settings in common.")).toBeVisible();

  await choose(page, "One");
  await page.getByRole("textbox", { name: "Clip name" }).fill("Opening");
  const opacity = page.getByRole("slider", { name: "Opacity" });
  await opacity.focus();
  // From inside the page: on a busy machine the test may be slower than the rest between two edits.
  await opacity.evaluate(async (slider) => {
    for (let i = 0; i < 3; i++) {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      await new Promise(requestAnimationFrame);
    }
  });
  await expect(opacity).toHaveAttribute("aria-valuenow", "97");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(opacity).toHaveAttribute("aria-valuenow", "100");
  await expect.poll(async () => (await clip()).name).toBe("Opening");
  expect((await clip()).transform.opacity).toBe(1);
});
