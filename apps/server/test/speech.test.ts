import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as tempPath } from "node:path";
import { expect, test } from "vitest";
import {
  findParts,
  fromBytes,
  join,
  lengthMs,
  openRecording,
  readPart,
  splitAtQuiet,
} from "../src/speech/pcm.ts";
import { alignScript, splitText, wordsFromCharacters } from "../src/speech/words.ts";

const heard = (list: string) =>
  list.split(" ").map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 90 }));

test("the script's own words get the times at which they were heard", () => {
  const words = alignScript(heard("welcome to picasso the video editor"), "Welcome to Picassio!");
  expect(words.map((w) => w.text)).toEqual(["Welcome", "to", "Picassio!"]);
  expect(words.map((w) => w.startMs)).toEqual([0, 100, 200]);
});

test("words that were joined, split, or missed still get a place in order", () => {
  const words = alignScript(heard("a voice over for 2026 here"), "a voiceover for twenty here");
  expect(words.map((w) => w.text)).toEqual(["a", "voiceover", "for", "twenty", "here"]);
  expect(words[1]).toMatchObject({ startMs: 100, endMs: 290 });
  for (const [i, word] of words.entries()) {
    expect(word.endMs).toBeGreaterThanOrEqual(word.startMs);
    if (i) expect(word.startMs).toBeGreaterThanOrEqual(words[i - 1]!.startMs);
  }
});

test("Hindi keeps its vowel signs", () => {
  const words = alignScript(heard("नमस्ते आप कैसे हैं"), "नमस्ते, आप कैसे हैं?");
  expect(words.map((w) => w.text)).toEqual(["नमस्ते,", "आप", "कैसे", "हैं?"]);
  expect(words.map((w) => w.startMs)).toEqual([0, 100, 200, 300]);
});

test("directions in brackets are not words", () => {
  const text = [..."[sad] Oh no"];
  const words = wordsFromCharacters(
    text,
    text.map((_, i) => i),
    text.map((_, i) => i + 1),
  );
  expect(words.map((w) => w.text)).toEqual(["Oh", "no"]);
});

test("long text is split between sentences, and nothing is lost", () => {
  const text = "One short sentence. ".repeat(40).trim();
  const parts = splitText(text, 100);
  expect(parts.every((p) => p.length <= 100 && p.endsWith("."))).toBe(true);
  expect(parts.join(" ")).toBe(text);
  expect(splitText("x".repeat(250), 100).join("")).toBe("x".repeat(250));
});

test("long sound is cut where it is quiet, and nothing is lost", async () => {
  const rate = 1000;
  const samples = Int16Array.from({ length: 65 * rate }, (_, i) =>
    // Silence between seconds 24 and 25, and between 48 and 49.
    Math.floor(i / rate) % 24 === 0 && i > rate ? 0 : i % 2 ? 9000 : -9000,
  );
  const sound = fromBytes(Buffer.from(samples.buffer), rate);
  const parts = splitAtQuiet(sound, 28);
  expect(parts.map(lengthMs).every((ms) => ms <= 28_000)).toBe(true);
  expect(join(parts).samples).toEqual(samples);
  expect(lengthMs(parts[0]!)).toBeGreaterThan(24_000);
  expect(lengthMs(parts[0]!)).toBeLessThan(25_000);

  // From a file, one part at a time, the cuts are the same.
  const path = tempPath(mkdtempSync(tempPath(tmpdir(), "picassio-pcm-")), "sound");
  writeFileSync(path, Buffer.from(samples.buffer));
  const recording = await openRecording(path, rate);
  const places = await findParts(recording, 28);
  expect(places.map(({ start, end }) => end - start)).toEqual(parts.map((p) => p.samples.length));
  const read = await Promise.all(places.map((p) => readPart(recording, p.start, p.end)));
  expect(join(read).samples).toEqual(samples);
});
