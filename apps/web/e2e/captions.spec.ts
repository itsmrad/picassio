import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { ClipOf } from "@picassio/core";
import { expect, media, test, upload } from "./setup.ts";

const SAID = "Um today we make coffee. Water goes in slowly.".split(" ").map((text, i) => ({
  text,
  startMs: 500 + i * 400 + (i > 4 ? 1500 : 0),
  endMs: 800 + i * 400 + (i > 4 ? 1500 : 0),
}));

test("words cut the video, captions are corrected and restyled, and subtitles download", async ({
  page,
  project,
}) => {
  // Listening to a file costs money, so only its answer is made up here.
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const response = await route.fetch();
    const asset = await response.json();
    await route.fulfill({ json: { ...asset, transcript: { language: "en", words: SAID } } });
  });
  const talk = media("talk.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.getByRole("tab", { name: "Captions" }).click();

  const cues = async () => {
    const { tracks } = await project.doc();
    const track = tracks.find((t) => t.role === "captions")!;
    return { style: track.captionStyle!, clips: track.clips as ClipOf<"caption">[] };
  };
  const text = async () =>
    (await cues()).clips.flatMap((c) => c.words.map((w) => w.text)).join(" ");
  const voiceMs = async () => {
    const { tracks } = await project.doc();
    const { clips } = tracks.find((t) => t.role === "voice")!;
    return clips.reduce((sum, c) => sum + c.durationMs, 0);
  };
  await page.getByRole("button", { name: "Add captions", exact: true }).click();
  await expect.poll(text).toBe("Um today we make coffee. Water goes in slowly.");

  await page.getByRole("option", { name: "make" }).dblclick();
  await page.getByRole("textbox", { name: "Correct word" }).fill("brew");
  await page.keyboard.press("Enter");
  await expect.poll(text).toContain("we brew coffee.");

  await page.getByRole("option", { name: "goes" }).click();
  await page.getByRole("option", { name: "slowly." }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  await expect.poll(text).toBe("Um today we brew coffee. Water");
  const before = await voiceMs();
  expect(before).toBeLessThan(6500);

  await page.getByRole("button", { name: "Cut pauses" }).click();
  await expect(page.getByRole("checkbox", { name: /Cut "Um"/ })).toBeChecked();
  await page.getByRole("button", { name: /^Cut \d+ parts$/ }).click();
  await expect.poll(text).toBe("today we brew coffee. Water");
  expect(await voiceMs()).toBeLessThan(before - 1000);

  // Split by hand, then choose a look: only another number of words groups captions again.
  const lines = async () => (await cues()).clips.map((c) => c.words.map((w) => w.text).join(" "));
  await page.getByRole("option", { name: "brew" }).click();
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect.poll(lines).toEqual(["today we", "brew coffee.", "Water"]);
  await expect(page.getByRole("option", { selected: true })).toHaveText("brew ");
  await page.getByText("Style", { exact: true }).click();
  await page.getByRole("button", { name: "Karaoke" }).click();
  await expect.poll(async () => (await cues()).style.highlight).toBe("karaoke");
  expect(await lines()).toEqual(["today we", "brew coffee.", "Water"]);
  await page.getByText("Words", { exact: true }).click();
  await page.getByRole("option", { name: "brew" }).click();
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect.poll(lines).toEqual(["today we brew coffee.", "Water"]);

  // Someone else cuts the first word away: a correction goes on, whatever the word's number is now.
  await page.getByRole("option", { name: "coffee." }).dblclick();
  const correction = page.getByRole("textbox", { name: "Correct word" });
  await correction.fill("te");
  const [first] = (await cues()).clips;
  const [cut, next] = first!.words;
  await project.edit({
    type: "range.delete",
    startMs: first!.startMs + cut!.startMs,
    endMs: first!.startMs + next!.startMs,
  });
  await expect(page.getByRole("option", { name: "today" })).toBeHidden();
  await expect(correction).toHaveValue("te");
  await page.keyboard.type("a.");
  await page.keyboard.press("Enter");
  await expect.poll(lines).toEqual(["we brew tea.", "Water"]);
  await expect(page.getByRole("option", { selected: true })).toHaveText("tea. ");

  // Locked captions would stay behind, so nothing is cut.
  const { id: trackId } = (await project.doc()).tracks.find((t) => t.role === "captions")!;
  const lock = (locked: boolean) =>
    project.edit({ type: "track.update", trackId, patch: { locked } });
  await lock(true);
  await expect(page.getByText(/is locked\. Unlock it in the timeline to change/)).toBeVisible();
  const uncut = await voiceMs();
  await page.keyboard.press("Delete");
  await expect(page.getByText(/Unlock it in the timeline, then cut\.$/).first()).toBeVisible();
  expect(await voiceMs()).toBe(uncut);
  await lock(false);
  await expect(page.getByText(/Unlock it in the timeline to change/)).toBeHidden();

  await page.getByText("Style", { exact: true }).click();
  await page.getByRole("button", { name: "Pop" }).click();
  await expect.poll(async () => (await cues()).style.highlight).toBe("pop");
  expect((await cues()).clips.every((c) => c.words.length <= 2)).toBe(true);

  await page.getByRole("button", { name: "More for captions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download subtitles" }).click();
  const srt = readFileSync(await (await download).path(), "utf8");
  expect(srt).toContain("we brew\n");

  const file = media("other.wav", "sine=220:d=1").replace(".wav", ".srt");
  writeFileSync(file, "1\n00:00:00,000 --> 00:00:01,000\nHello there\n");
  await page.getByLabel("Subtitle file").setInputFiles(file);
  await expect.poll(text).toBe("Hello there");
});

test("the language and the price come before anything is transcribed", async ({
  page,
  project,
}) => {
  // Listening costs money, so the server's answer is made up here.
  const asked: unknown[] = [];
  const message = "Free transcripts are only for English. If this is English, choose it.";
  const failed = (code: string, message: string) => ({
    status: 422,
    json: { error: { code, message } },
  });
  await page.route("**/api/generate/*/transcript", (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill(failed("plan", "Your plan does not include this."));
  });
  await page.route("**/api/generate/*/transcript/estimate", (route) => {
    const { language } = route.request().postDataJSON();
    if (!language) return route.fulfill(failed("choose_language", message));
    const free = { provider: null, model: "small", usd: 0, seconds: 9 };
    const paid = { provider: "elevenlabs", model: "scribe", usd: 0.054, seconds: 12 };
    return route.fulfill({ json: language === "en" ? free : paid });
  });
  const talk = media("talk.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await expect.poll(async () => Object.keys((await project.doc()).assets).length).toBe(1);
  await page.getByRole("tab", { name: "Captions" }).click();

  const transcribe = page.getByRole("button", { name: "Transcribe" });
  await expect(transcribe).toBeDisabled();
  const choose = async (language: string) => {
    await page.getByRole("combobox", { name: "Spoken language" }).click();
    await page.getByRole("option", { name: language }).click();
  };
  await choose("Detect the language");
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(transcribe).toBeDisabled();
  await choose("French");
  await expect(transcribe).toHaveText("Transcribe$0.05");
  await expect(page.getByText("Takes about 10 seconds, with ElevenLabs.")).toBeVisible();
  await choose("English");
  await expect(page.getByText("Free. Takes about 10 seconds.")).toBeVisible();
  await expect(transcribe).toHaveText("Transcribe");
  await transcribe.click();
  await expect(page.getByText("Your plan does not include this.").first()).toBeVisible();
  expect(asked).toEqual([{ language: "en" }]);
});

test("captions are translated after the price is shown: replaced, both, or only a file", async ({
  page,
  project,
}) => {
  const words = "We make videos together in 2026.".split(" ").map((text, i) => ({
    ...{ text, startMs: i * 400, endMs: i * 400 + 300 },
  }));
  await project.edit({
    type: "captions.set",
    trackId: "trk_captions",
    clips: [{ type: "caption", id: "one", startMs: 0, durationMs: 3000, words }],
  });
  const captions = async () =>
    (await project.doc()).tracks
      .filter((t) => t.role === "captions")
      .map((t) =>
        (t.clips as ClipOf<"caption">[]).flatMap((c) => c.words.map((w) => w.text)).join(" "),
      );
  const [hindi, urdu, english] = [
    "हम 2026 में एक साथ वीडियो बनाएँगे।",
    "ہم 2026 میں ایک ساتھ ویڈیو بنائیں گے۔",
    "We make videos together in 2026.",
  ];
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  const start = page.getByRole("button", { name: /^Translate/ });
  await expect(start).toBeDisabled();
  const choose = async (field: string, option: string) => {
    await page.getByRole("combobox", { name: field }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await page.getByRole("combobox", { name: "Translate into" }).click();
  await expect(page.getByRole("option").first()).toHaveText("Hindi");
  await page.getByRole("option", { name: "Hindi" }).click();
  await expect(start).toHaveText("Translateunder $0.01");
  await start.click();
  await expect.poll(captions).toEqual([hindi]);
  await expect(page.getByText("The captions are in Hindi now.")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(captions).toEqual([english]);

  await choose("Translate into", "Urdu");
  await choose("What to make", "Show both languages");
  await start.click();
  await expect.poll(captions).toEqual([english, urdu]);

  await choose("What to make", "Only a subtitle file");
  await start.click();
  await expect(page.getByText("Your Urdu subtitles are ready.")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download VTT" }).click();
  const vtt = readFileSync(await (await download).path(), "utf8");
  expect(vtt).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:03\.000\nہم 2026/);
  expect(await captions()).toEqual([english, urdu]);
});

test("words in the wrong language are written down again, for a price that is shown", async ({
  page,
  project,
}) => {
  let words = ["Wrong", "words"];
  let job: Record<string, unknown> | undefined;
  const asked: unknown[] = [];
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const asset = await (await route.fetch()).json();
    const said = words.map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 }));
    await route.fulfill({ json: { ...asset, transcript: { language: "en", words: said } } });
  });
  await page.route(/\/api\/projects\/\w+\/jobs\?type=asset\.transcribe/, (route) =>
    route.fulfill({ json: job ? [job] : [] }),
  );
  await page.route("**/api/generate/*/transcript/estimate", (route) =>
    route.fulfill({ json: { provider: "elevenlabs", model: "scribe", usd: 0.054, seconds: 12 } }),
  );
  await page.route("**/api/generate/*/transcript", (route) => {
    asked.push(route.request().postDataJSON());
    const [assetId] = new URL(route.request().url()).pathname.split("/").slice(3);
    job = {
      ...{ id: "tsk_again", type: "asset.transcribe", projectId: project.id, assetId },
      ...{ status: "running", progress: 0.3, message: "Listening" },
      ...{ result: null, error: null, createdAt: new Date().toISOString(), finishedAt: null },
    };
    return route.fulfill({ status: 202, json: job });
  });
  const talk = media("talk.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.getByRole("tab", { name: "Captions" }).click();
  await expect(page.getByRole("option", { name: "Wrong" })).toBeVisible();

  await page.getByRole("button", { name: "More for captions" }).click();
  await page.getByRole("menuitem", { name: "Transcribe again" }).click();
  const box = page.getByRole("region", { name: "Transcribe again" });
  await box.getByRole("combobox", { name: "Spoken language" }).click();
  await page.getByRole("option", { name: "French" }).click();
  await box.getByRole("button", { name: "Transcribe $0.05" }).click();
  await expect(box.getByText("Listening", { exact: true })).toBeVisible();
  expect(asked).toEqual([{ language: "fr" }]);

  words = ["Bonjour"];
  job = { ...job, status: "succeeded", progress: 1 };
  await expect(page.getByRole("option", { name: "Bonjour" })).toBeVisible();
  await expect(box).toBeHidden();
});
