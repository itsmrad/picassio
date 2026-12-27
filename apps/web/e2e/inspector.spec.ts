import { basename } from "node:path";
import type { ClipOf } from "@picassio/core";
import { expect, media, test, upload } from "./setup.ts";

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
