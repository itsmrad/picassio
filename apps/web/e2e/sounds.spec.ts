import type { ClipOf } from "@picassio/core";
import { expect, test } from "./setup.ts";

test("music is heard before it is added, then plays under the whole video", async ({
  page,
  project,
}) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add List" }).click();
  const soundsOf = async (role: string) => {
    const { tracks } = await project.doc();
    return tracks.filter((t) => t.role === role).flatMap((t) => t.clips) as ClipOf<"audio">[];
  };
  await expect.poll(async () => (await soundsOf("main")).length).toBe(1);
  const [{ durationMs }] = (await soundsOf("main")) as [ClipOf<"audio">];

  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Music" }).click();
  await expect(page.getByRole("region", { name: "Calm" })).toContainText("Easy stroll");
  await page.getByRole("button", { name: "Listen to Easy stroll" }).click();
  const isPlaying = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("audio")]
        .filter((a) => !a.paused)
        .map((a) => a.currentTime > 0),
    );
  await expect.poll(isPlaying).toEqual([true]);
  // Only one at a time.
  await page.getByRole("button", { name: "Listen to Good news" }).click();
  await expect(page.getByRole("button", { name: "Stop Good news" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Listen to Easy stroll" })).toBeVisible();

  await page.keyboard.press("Home");
  await page.getByRole("button", { name: "Add Easy stroll to the timeline" }).click();
  await expect.poll(async () => (await soundsOf("music")).length).toBe(1);
  const [music] = await soundsOf("music");
  expect(music).toMatchObject({ name: "Easy stroll", startMs: 0, durationMs });
  expect(music!.fadeOutMs).toBeGreaterThan(0);

  await page.getByRole("radio", { name: "Effects" }).click();
  await page.getByRole("button", { name: "Add Pop to the timeline" }).click();
  await expect.poll(async () => (await soundsOf("sfx")).length).toBe(1);

  // An added sound is ordinary media from now on.
  await page.getByRole("radio", { name: "Your media" }).click();
  await expect(page.getByRole("button", { name: /^Add Easy stroll/ })).toBeVisible();

  // What was looked for is still there after a look somewhere else.
  const search = page.getByRole("searchbox", { name: "Search media" });
  await search.fill("pop");
  await page.getByRole("radio", { name: "Music" }).click();
  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByRole("radio", { name: "Music" })).toBeChecked();
  await page.getByRole("radio", { name: "Your media" }).click();
  await expect(search).toHaveValue("pop");
  await expect(page.getByRole("button", { name: /^Add Easy stroll/ })).toBeHidden();
});
