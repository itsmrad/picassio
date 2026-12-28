import { basename } from "node:path";
import type { ClipOf } from "@picassio/core";
import { expect, media, test, upload } from "./setup.ts";

const TEXT = "Um today we make coffee. Water um goes in slowly.";
const SAID = TEXT.split(" ").map((text, i) => ({
  text,
  startMs: 500 + i * 500,
  endMs: 850 + i * 500,
}));

test("a word is found, all its repeats are cut after a look, and cut words come back", async ({
  page,
  project,
}) => {
  // Listening to a file costs money, so only its answer is made up here.
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const response = await route.fetch();
    const asset = await response.json();
    await route.fulfill({ json: { ...asset, transcript: { language: "en", words: SAID } } });
  });
  const talk = media("words.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("button", { name: "Add captions", exact: true }).click();

  const text = async () => {
    const { tracks } = await project.doc();
    const cues = tracks.find((t) => t.role === "captions")!.clips as ClipOf<"caption">[];
    return cues.flatMap((c) => c.words.map((w) => w.text)).join(" ");
  };
  const voiceMs = async () => {
    const { tracks } = await project.doc();
    return tracks.find((t) => t.role === "voice")!.clips.reduce((sum, c) => sum + c.durationMs, 0);
  };
  await expect.poll(text).toBe(TEXT);
  const whole = await voiceMs();

  const find = page.getByRole("searchbox", { name: "Find words" });
  const chosen = page.getByRole("option", { selected: true });
  await find.fill("um");
  await find.press("Enter");
  await expect(page.getByText("1 of 2")).toBeVisible();
  await expect(chosen).toHaveText("Um ");
  await find.press("Enter");
  await expect(page.getByText("2 of 2")).toBeVisible();
  // The word at the playhead is marked.
  await expect(chosen).toHaveAttribute("data-spoken");

  // A look at them first: the one that is unticked stays.
  await page.getByRole("button", { name: "Cut all" }).click();
  const second = page.getByRole("checkbox", { name: "Cut make coffee. Water um goes in slowly." });
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await second.click();
  await expect(page.getByRole("button", { name: "Cut 1 part", exact: true })).toBeVisible();
  await second.click();
  await page.getByRole("button", { name: "Cut 2 parts" }).click();
  await expect.poll(text).toBe("today we make coffee. Water goes in slowly.");
  await expect(page.getByText("Not said")).toBeVisible();
  await expect(find).toBeFocused();
  await find.press("Escape");

  // Cut words stay in the text, crossed out. A press brings one back.
  await expect(page.getByRole("option", { name: "goes", exact: true })).toHaveAccessibleDescription(
    "Cut before this: um",
  );
  await page.getByTitle("Bring back").nth(1).click();
  await expect.poll(text).toBe("today we make coffee. Water um goes in slowly.");
  // The same from the keyboard, beside the chosen word.
  await page.getByRole("option", { name: "today" }).click();
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect.poll(text).toBe(TEXT);
  await expect.poll(voiceMs).toBe(whole);
  await expect(page.getByTitle("Bring back")).toHaveCount(0);

  // One undo takes back all that came with the words.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(text).toBe("today we make coffee. Water um goes in slowly.");
  // Space plays from the transcript too, and the mark goes along with the sound.
  await page.getByRole("option", { name: "today" }).click();
  await page.keyboard.press("Space");
  await expect(page.getByRole("option", { name: "coffee." })).toHaveAttribute("data-spoken");
  await page.keyboard.press("Space");

  // Ctrl+X takes the chosen words, not the clip that is selected in the timeline.
  const voice = (await project.doc()).tracks.find((t) => t.role === "voice")!;
  const clip = page.locator(`[data-clip="${voice.clips.at(-1)!.id}"]`);
  await clip.click();
  await expect(clip).toHaveAttribute("aria-selected", "true");
  await page.getByRole("option", { name: "goes", exact: true }).click();
  await page.getByRole("option", { name: "in", exact: true }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(text).toBe("today we make coffee. Water um slowly.");
});
