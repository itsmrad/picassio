import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHOSEN_SOUNDS } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";

import { loadConfig } from "../src/env.ts";
import type { Shot } from "../src/films/faults.ts";
import { MEASURE, type Recording, recordingIn, soundFaults } from "../src/films/sound.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";

/** Real sounds, broken on purpose, in films that are only a timeline. */
const folder = mkdtempSync(join(tmpdir(), "picassio-film-sound-"));
const files = new Map<string, Recording>();
const ffmpeg = new Ffmpeg(loadConfig({}));
const library = (id: string) => join(import.meta.dirname, `../library/${id}.webm`);

async function measure(name: string, path: string) {
  const { stdout, log } = await ffmpeg.run(["-i", path, "-vn", "-af", MEASURE, "-f", "null", "-"]);
  files.set(name, recordingIn(stdout.toString(), log));
}
async function make(name: string, ...args: string[]) {
  const path = join(folder, `${name}.wav`);
  await ffmpeg.run([...args, path]);
  await measure(name, path);
}
/** Like speech for a meter: a voice that goes up and down, with pauses. */
const TALK =
  "aevalsrc='0.3*(sin(2*PI*150*t+4*sin(5*t))+0.6*sin(2*PI*900*t+9*sin(7*t))+0.3*sin(2*PI*2300*t))*(0.7+0.3*sin(2*PI*4*t))*lt(mod(t,1.5),1.2)':d=5";
const from = (source: string) => ["-f", "lavfi", "-i", source];

beforeAll(async () => {
  const both = ["-filter_complex", "[0][1]amix=normalize=0"];
  await Promise.all([
    ...CHOSEN_SOUNDS.map(({ id }) => measure(id, library(id))),
    make("voice", ...from(TALK)),
    make("crackles", ...from(TALK), "-af", "volume=20dB"),
    make("left", ...from(TALK), "-af", "pan=stereo|c0=c0|c1=0*c0"),
    make("hiss", ...from(TALK), ...from("anoisesrc=a=0.03:d=5"), ...both),
  ]);
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true }));

interface Part {
  is: "voice" | "music" | "sfx";
  sound: string;
  at?: number;
  seconds?: number;
  gainDb?: number;
  fade?: number;
}
/** What is wrong with a film in which these sounds play. Each voice is a shot. */
function heard(...parts: Part[]) {
  return heardIn({}, ...parts);
}
function heardIn(more: { captions?: boolean; video?: string }, ...parts: Part[]) {
  const clips = parts.map(({ is, sound, at = 0, seconds, gainDb = 0, fade = 1 }, i) => ({
    is,
    ...{ type: "audio", id: `${sound}-${i}`, assetId: sound, name: sound, inMs: 0, speed: 1 },
    ...{ startMs: at * 1000, gainDb, muted: false, fadeInMs: fade * 200, fadeOutMs: fade * 1000 },
    durationMs: seconds ? seconds * 1000 : files.get(sound)!.moments.length * 50,
  }));
  const tracks = ["voice", "music", "sfx"].map((role) => ({
    ...{ id: role, role, muted: false, gainDb: 0 },
    clips: clips.filter(({ is }) => is === role),
  }));
  for (const track of tracks)
    for (const clip of track.clips) if (clip.assetId === more.video) clip.type = "video";
  if (more.captions) {
    const caption = { type: "caption", id: "words", startMs: 0, durationMs: 10_000 };
    tracks.push({ id: "captions", role: "captions", clips: [caption] } as never);
  }
  const ducking = { enabled: !!more.captions, amountDb: -12, attackMs: 200, releaseMs: 400 };
  const doc = { tracks, assets: {}, audio: { ducking } } as never;
  const shots = clips
    .filter(({ is }) => is === "voice")
    .map(({ id, assetId, startMs, durationMs }) => ({
      ...{ id, line: "x", made: { voice: assetId }, startMs, endMs: startMs + durationMs },
      isWhole: true,
    }));
  const end = Math.max(...clips.map((c) => c.startMs + c.durationMs));
  return soundFaults(doc, shots as unknown as Shot[], files, end);
}
const about = (...parts: Part[]) => heard(...parts).map(({ what }) => what);

test("a film of a hum and rain, without a voice, is noise", () => {
  const faults = heard(
    { is: "music", sound: "open-question", seconds: 30, gainDb: -6 },
    { is: "sfx", sound: "rain", at: 3, seconds: 4, fade: 0.08 },
    { is: "sfx", sound: "pop", at: 23, gainDb: -12 },
  );
  expect(faults).toMatchObject([
    { what: '"open-question" is one long hum, without a beat or a melody.', isSure: true },
    { what: expect.stringContaining('"rain" is heard as noise'), isSure: true },
  ]);
  expect(faults.map(({ repair }) => repair?.clipIds[0])).toEqual(["open-question-0", "rain-1"]);
});

test("all other music of the library passes, alone and under a voice", () => {
  const music = CHOSEN_SOUNDS.filter(({ kind, id }) => kind === "music" && id !== "open-question");
  expect(music.length).toBeGreaterThan(8);
  for (const { id } of music) {
    expect(about({ is: "music", sound: id, seconds: 30 }), id).toEqual([]);
    const under: Part = { is: "music", sound: id, seconds: 12, gainDb: -12 };
    const voices = [0, 6].map((at): Part => ({ is: "voice", sound: "voice", at }));
    expect(about(under, ...voices), id).toEqual([]);
  }
});

const music: Part = { is: "music", sound: "easy-stroll", seconds: 10, gainDb: -14 };
const voice: Part = { is: "voice", sound: "voice", at: 1 };
test.each<[string, Part[], RegExp, object | undefined]>([
  [
    "loud rain",
    [{ is: "sfx", sound: "rain", at: 2, seconds: 3, fade: 2 }],
    /"rain" is heard as noise/,
    {},
  ],
  [
    "a loud hit",
    [{ is: "sfx", sound: "hit-deep", at: 2, gainDb: 6, fade: 0 }],
    /"hit-deep" is louder than the v/,
    {},
  ],
  ["a clipped voice", [{ ...voice, sound: "crackles" }], /"crackles" crackles/, undefined],
  ["one side", [{ ...voice, sound: "left" }], /"left" is heard on one side only/, undefined],
  ["hiss", [{ ...voice, sound: "hiss" }], /Hiss is heard between the words/, undefined],
])("%s is found beside a good voice and good music", (_, bad, what, repair) => {
  const faults = heard(music, ...(bad[0]!.is === "voice" ? [] : [voice]), ...bad);
  expect(faults.map((f) => f.what)).toEqual([expect.stringMatching(what)]);
  expect(faults[0]!.isSure).toBe(true);
  if (repair) expect(faults[0]!.repair!.changeDb).toBeLessThan(-3);
  else expect(faults[0]!.repair).toBeUndefined();
});

test("music is not turned down for captions that nobody speaks", () => {
  const effect: Part = { is: "sfx", sound: "hit-deep", at: 2, gainDb: -20, fade: 0 };
  expect(heardIn({ captions: true }, music, effect)).toMatchObject([
    { what: expect.stringContaining("as if somebody spoke"), repair: { steadyMusic: true } },
  ]);
  expect(heardIn({ captions: true }, music, voice)).toEqual([]);
});

test("the sound of the user's own video is told, and never changed", () => {
  const rain: Part = { is: "sfx", sound: "rain", at: 2, seconds: 3, fade: 2 };
  const [fault, ...more] = heardIn({ video: "rain" }, music, voice, rain);
  expect(more).toEqual([]);
  expect(fault!.what).toContain('"rain" is heard as noise');
  expect(fault!.repair).toBeUndefined();
});

test("music over the voice, and music that breaks off, are found and can be repaired", () => {
  expect(heard({ ...music, gainDb: 4 }, voice)).toMatchObject([
    {
      what: expect.stringMatching(/the voice in shot voice-1, so its/),
      repair: { changeDb: expect.any(Number) },
    },
  ]);
  expect(heard({ ...music, fade: 0 }, voice)).toMatchObject([
    { what: '"easy-stroll" breaks off, without a fade.', repair: { fadeOutMs: 800 } },
  ]);
  expect(about({ ...music, seconds: 3 }, { ...voice, at: 6 })).toEqual([
    expect.stringMatching(/^Nothing is heard from (2\.\d+|3)-6s/),
  ]);
});
