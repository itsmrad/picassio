import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyProject, type ProjectDoc } from "@picassio/core";
import { type FilmPlan, wordsIn } from "@picassio/scenes";
import { afterAll, expect, test } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { loadConfig } from "../src/env.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { holesIn, loudIn, repeatMusic, wordsWrong } from "../src/scenes/hear.ts";
import { watch } from "../src/scenes/watch.ts";

/** A finished film with something wrong in it, made by FFmpeg, and what is found. */
const ffmpeg = new Ffmpeg(loadConfig({ NODE_ENV: "test" }));
const work = mkdtempSync(join(tmpdir(), "picassio-test-"));
const never = new AbortController().signal;
afterAll(() => rmSync(work, { recursive: true, force: true }));

const shots = [
  { id: "one", from: 0, frames: 36 },
  { id: "two", from: 36, frames: 48 },
  { id: "three", from: 84, frames: 30 },
] as FilmPlan["shots"];
const MOVING = "testsrc2=s=216x384:r=24";
const OTHER = "mandelbrot=s=216x384:r=24:start_scale=0.4,hue=b=2";
const BLACK = "color=black:s=216x384:r=24";
const STILL = "testsrc2=s=216x384:r=24,select=eq(n\\,0),loop=-1:1,setpts=N/24/TB";

/** Joins these pictures, each for so many frames, and packs them as films are packed. */
async function film(name: string, ...parts: [source: string, frames: number][]) {
  const path = join(work, `${name}.mp4`);
  const each = parts.map(([source, n], i) => `${source},trim=end_frame=${n},setsar=1[p${i}]`);
  const all = `${each.join(";")};${parts.map((_, i) => `[p${i}]`).join("")}concat=n=${parts.length},format=yuv420p[v]`;
  const pack = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "17", path];
  await ffmpeg.run(["-filter_complex", all, "-map", "[v]", ...pack]);
  return watch({ ffmpeg }, path, { shape: "9:16", shots }, never);
}

test("a film as it was planned has nothing wrong", async () => {
  expect(await film("good", [MOVING, 36], [OTHER, 48], [MOVING, 30])).toEqual([]);
});

test("black, frozen, and wrongly cut shots are found by name", async () => {
  expect(await film("black", [MOVING, 36], [BLACK, 48], [MOVING, 30])).toEqual([
    { shot: "two", what: "shot two: the picture is black for 2.0s, from 0.0s on." },
  ]);
  expect(await film("still", [MOVING, 36], [STILL, 48], [OTHER, 30])).toMatchObject([
    { shot: "two", what: expect.stringContaining("frozen for 2.0s") },
  ]);
  expect(await film("late", [MOVING, 40], [OTHER, 44], [MOVING, 30])).toEqual([
    { shot: "two", what: "shot two: it does not begin where it was planned." },
  ]);
  expect(await film("short", [MOVING, 36], [OTHER, 48])).toEqual([
    { what: "The film is 3.5s long and not 4.8s." },
  ]);
});

const sound = {
  lines: [
    { who: "ivy", text: "This cake is alive.", voice: "v1", from: 0.5, seconds: 1 },
    { who: "tom", text: "Run!", voice: "v2", from: 3, seconds: 0.5 },
  ],
  noises: [],
} as unknown as FilmPlan["sound"];

test("holes in the sound and a voice that drowns are found, and a short silence is not", () => {
  const loud = (from: number, to: number, db: number) => (_: number, i: number) =>
    i >= from * 24 && i < to * 24 ? db : -60;
  const frames = Array(24 * 5).fill(0);
  expect(holesIn(frames.fill(-20), { sound })).toEqual({ wrong: [], silent: [] });
  expect(holesIn(frames.map(loud(0, 1.7, -20)), { sound }).wrong).toEqual([
    "Nothing is heard for 3.3s, from 1.7s on.",
    '"Run!" cannot be heard.',
  ]);
  const breath = frames.map((_, i) => (i >= 40 && i < 65 ? -90 : -20));
  expect(holesIn(breath, { sound }).wrong).toEqual([]);
  const late = frames.map((_, i) => (i < 18 ? -90 : -20));
  expect(holesIn(late, { sound }).silent).toEqual([{ from: 0, to: 0.75 }]);
});

test("loudness is measured for each frame", () => {
  const second = Buffer.alloc(24_000);
  for (let i = 6000; i < 12_000; i++) second.writeInt16LE(i % 2 ? 16384 : -16384, i * 2);
  const all = loudIn(second);
  expect(all).toHaveLength(24);
  expect(all[2]).toBeLessThan(-100);
  expect(all[20]).toBeCloseTo(-6, 1);
});

/** A project with two voices, their captions, and music, as `arrange` lays them. */
function laid(change: { cut?: number; caption?: string; music?: number } = {}) {
  const draft = new Draft(emptyProject());
  const placed: string[] = [];
  const add = (role: "voice" | "music" | "captions", clip: object & { id: string }) => {
    const { startMs = 0, durationMs = 0 } = clip as { startMs?: number; durationMs?: number };
    const track = draft.trackFor(role, startMs, durationMs);
    draft.do({ type: "clip.add", trackId: track.id, clip: clip as never });
    placed.push(clip.id);
  };
  for (const id of ["v1", "v2", "m"])
    draft.do({
      type: "asset.add",
      asset: {
        id,
        kind: "audio",
        name: id,
        durationMs: 60_000,
        width: null,
        height: null,
        hasAudio: true,
      },
    });
  const audio = (id: string, startMs: number, durationMs: number) => ({
    ...{ type: "audio", id: `c_${id}`, name: id, assetId: id, startMs, durationMs },
  });
  add("music", audio("m", 0, change.music ?? 5000));
  add("voice", audio("v1", 500, change.cut ?? 1100));
  add("voice", audio("v2", 3000, 600));
  const words = (change.caption ?? "This cake is alive. Run!").split(" ");
  for (const [i, text] of words.entries()) {
    const at = 500 + i * 400;
    const word = { text, startMs: 0, endMs: 300 };
    add("captions", {
      ...{ type: "caption", id: `w${i}`, startMs: at, durationMs: 300, words: [word] },
    } as never);
  }
  return { doc: draft.doc as ProjectDoc, plan: { seconds: 5, sound }, placed, library: [] };
}

test("each line is whole, at its time, and in the captions", () => {
  expect(wordsWrong(laid())).toEqual([]);
  expect(wordsWrong(laid({ cut: 700 }))).toEqual([
    '"This cake is alive." is cut off before its end.',
  ]);
  expect(wordsWrong(laid({ caption: "This cake is Run!" }))).toEqual([
    'The captions do not have the words that are spoken, from "alive" on.',
  ]);
  const heard = (text: string) => {
    const words = text.split(" ").map((one) => ({ text: one, startMs: 0, endMs: 1 }));
    return [{ id: "v1", transcript: { language: "en", words } }] as unknown as Asset[];
  };
  expect(wordsWrong({ ...laid(), library: heard("this cake is a life") })).toEqual([]);
  expect(wordsWrong({ ...laid(), library: heard("welcome to my channel") })[0]).toContain(
    'says something else: "welcome to my channel"',
  );
});

test("a sentence without spaces that was heard as one word is the same sentence", () => {
  const text = "昨日、私は帽子を買いました。";
  const film = laid({ caption: text });
  const lines = [{ who: "ivy", text, voice: "v1", from: 0.5, seconds: 1 }];
  const words = wordsIn(text).map((word) => ({ text: word.text, from: 0.5, to: 1 }));
  const plan = { ...film.plan, sound: { lines: [{ ...lines[0]!, words }], noises: [] } };
  const heard = { words: [{ text: "昨日私は帽子を買いました", startMs: 0, endMs: 900 }] };
  const library = [{ id: "v1", transcript: { language: "ja", ...heard } }] as unknown as Asset[];
  expect(wordsWrong({ ...film, plan: plan as never, library }).join()).not.toContain("says");
});

test("music that is shorter than the film goes on until its end", () => {
  const film = laid({ music: 2000 });
  const draft = new Draft(film.doc);
  const added = repeatMusic(draft, film);
  expect(added).toHaveLength(2);
  const music = draft.doc.tracks.filter((t) => t.role === "music").flatMap((t) => t.clips);
  expect(music.map((c) => [c.startMs, c.durationMs])).toEqual([
    [0, 2000],
    [2000, 2000],
    [4000, 1000],
  ]);
  const whole = laid();
  expect(repeatMusic(new Draft(whole.doc), whole)).toEqual([]);
});
