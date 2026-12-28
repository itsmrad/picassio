import { basename } from "node:path";
import { expect, media, test, upload } from "./setup.ts";

/** One word every 3.4 seconds. */
const SAID = Array.from({ length: 60 }, (_, i) => ({
  text: `word${i}`,
  startMs: 500 + i * 3400,
  endMs: 900 + i * 3400,
}));

test("after a cut of the pauses, the playhead and the transcript are at the same words", async ({
  page,
  project: _,
}) => {
  // Listening to a file costs money, so only its answer is made up here.
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const response = await route.fetch();
    const asset = await response.json();
    await route.fulfill({ json: { ...asset, transcript: { language: "en", words: SAID } } });
  });
  const talk = media("long-talk.wav", "sine=220:d=205");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.getByRole("tab", { name: "Captions" }).click();

  const word = page.getByRole("option", { name: "word45", exact: true });
  await word.click();
  await page.getByRole("button", { name: "Cut pauses" }).click();
  await expect(page.getByText(/^\d:\d\d shorter$/)).toBeVisible();
  await page.getByRole("button", { name: /^Cut \d+ parts$/ }).click();
  await expect(word).toHaveAttribute("data-spoken");
  await expect(word).toBeInViewport();
});

test("a time can be typed where seconds are counted", async ({ page, project }) => {
  await project.edit({
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { id: "clip_title", type: "text", startMs: 0, durationMs: 1_200_000, text: "Long" },
  });
  await expect(page.locator('[data-clip="clip_title"]')).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByText("Only a part").click();
  await dialog.getByRole("spinbutton", { name: "From" }).fill("12:30");
  await dialog.getByRole("spinbutton", { name: "To" }).fill("0:13:05");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("spinbutton", { name: "From" })).toHaveValue("750");
  await expect(dialog.getByRole("spinbutton", { name: "To" })).toHaveValue("785");
});

test("changes older than the newest 200 can be read", async ({ page, project }) => {
  const canvas = (fps: 24 | 25 | 30) => project.edit({ type: "project.update", canvas: { fps } });
  await project.edit({
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { id: "clip_title", type: "text", startMs: 0, durationMs: 1000, text: "Old" },
  });
  // Rows with the same name become one, which counts them.
  for (let i = 0; i < 210; i++) await canvas(i % 2 ? 30 : 25);
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("Edit (200 times)")).toBeVisible();
  await page.getByRole("button", { name: "Show older changes" }).click();
  await expect(page.getByText("Edit (211 times)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show older changes" })).toBeHidden();
  // A new edit leaves the list open as far as it was.
  await canvas(24);
  await expect(page.getByText("Edit (212 times)")).toBeVisible();
});
