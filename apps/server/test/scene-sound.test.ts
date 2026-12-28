import { mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilmInput } from "@picassio/scenes";
import { afterAll, beforeAll, expect, test } from "vitest";
import { mixScene } from "../scripts/mix-scene.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { FFMPEG, FFPROBE } from "./style/references.ts";

/** The sound of a short film, made, placed, and mixed as in the app, with real FFmpeg. */

const FILM: FilmInput = {
  title: "The late loaf",
  cast: { nell: { kind: "person" }, orrin: { kind: "person" } },
  places: {
    lane: { from: "street", people: { nell: { at: [-2, 1.6] } } },
    shop: { from: "shop", people: { nell: { at: [2, 1.6] }, orrin: { at: [-1.4, 1.2] } } },
  },
  shots: [
    {
      ...{ id: "walk", place: "lane", seconds: 3 },
      does: [{ who: "nell", do: "walk", to: [2.4, 1.6], at: 0.3 }],
    },
    {
      ...{ id: "knock", place: "shop", seconds: 3 },
      does: [
        { who: "nell", do: "knock", to: "door", at: 0.3, for: 1.4 },
        { who: "door", do: "close", at: 1.9 },
      ],
      sounds: [{ sound: "knock", at: 0.3, word: "KNOCK" }],
    },
    {
      ...{ id: "talk", place: "shop", seconds: 4 },
      says: [{ who: "orrin", text: "We are closed, go home now.", voice: "v1", at: 0.4 }],
    },
    {
      ...{ id: "fall", place: "shop", seconds: 3 },
      does: [{ who: "orrin", do: "fall", at: 1 }],
      sounds: [{ sound: "slam", at: 1.4, word: "CRASH", hit: true }],
    },
  ],
  score: {
    parts: [{ shot: "walk", play: ["box", "pluck", "strings"], chords: "Dm Bb", tune: "D5 A5" }],
  },
};
const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });
const RATE = 48_000;
const FRAME = 1 / 24;

let out: string;
let made: Awaited<ReturnType<typeof mixScene>>;
beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "scene-sound-"));
  // Not words, but as loud and as uneven as somebody who speaks: a buzz that opens and closes.
  const buzz =
    "aevalsrc='0.25*(sin(2*PI*140*t)+0.7*sin(2*PI*560*t)+0.5*sin(2*PI*1400*t))*pow(sin(PI*3.2*t),2)':d=3:s=48000";
  await ffmpeg.run(["-f", "lavfi", "-i", buzz, "-ac", "1", join(out, "v1.wav")]);
  made = await mixScene(ffmpeg, FILM, out, out);
}, 60_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

async function wave(name: string) {
  const args = ["-i", join(out, `${name}.wav`), "-ac", "1", "-f", "f32le", "pipe:1"];
  const { stdout } = await ffmpeg.run(args);
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4);
}
const loud = (sound: Float32Array, from: number, to: number) => {
  const part = sound.subarray(Math.max(0, Math.round(from * RATE)), Math.round(to * RATE));
  return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};
const decibels = (a: number, b: number) => 20 * Math.log10(a / b);

test("in the finished mix each contact is heard within one frame of the picture", async () => {
  const contacts = await wave("contacts");
  const clear = made.heard.filter((h) => !["rustle", "creak"].includes(h.sound));
  expect(clear.map((h) => h.sound)).toEqual(
    expect.arrayContaining(["step", "knock", "slam", "thump", "clatter"]),
  );
  for (const { at, why } of clear) {
    // Where the sound grows most in 4 ms, against the 12 ms before.
    let [best, most] = [0, 0];
    for (let t = at - 0.1; t < at + 0.1; t += 0.001) {
      const grows = loud(contacts, t, t + 0.004) / (loud(contacts, t - 0.012, t) + 1e-4);
      if (grows > most) [best, most] = [t, grows];
    }
    expect(Math.abs(best - at), `${why} at ${at.toFixed(3)}`).toBeLessThan(FRAME);
    expect(most, why).toBeGreaterThan(2);
  }
});

test("the voice stands over the music, the music over the place, and the film is as loud as others", async () => {
  const [voice, music, rooms] = await Promise.all(["voice", "music", "rooms"].map(wave));
  // While somebody speaks.
  const [from, to] = [6.6, 9.2];
  const under = decibels(loud(voice!, from, to), loud(music!, from, to));
  expect(under).toBeGreaterThan(8);
  expect(under).toBeLessThan(13);
  expect(decibels(loud(music!, from, to), loud(rooms!, from, to))).toBeGreaterThan(4);
  const { mix } = made.measured;
  expect(Math.abs(mix!.lufs + 14)).toBeLessThan(0.5);
  expect(mix!.truePeakDb).toBeLessThan(-1);
});

test("it is quiet before the big moment, and nowhere dead", async () => {
  const [mix, rooms] = await Promise.all(["mix", "rooms"].map(wave));
  const hit = made.plan.sound.noises.find((n) => n.hit)!.from;
  expect(decibels(loud(mix!, hit, hit + 0.15), loud(mix!, hit - 0.2, hit - 0.05))).toBeGreaterThan(
    25,
  );
  for (let t = 0.2; t < made.plan.seconds - 0.6; t += 0.25)
    expect(loud(rooms!, t, t + 0.25), `at ${t}`).toBeGreaterThan(0.0005);
});

test("a film that is told by one voice is mixed with it, on the times of its words", async () => {
  // Said late, which only the file with the times knows.
  await writeFile(
    join(out, "v1.json"),
    JSON.stringify([0, 1.2, 1.5, 1.8].map((t) => [t, t + 0.2])),
  );
  const { plan, measured } = await mixScene(
    ffmpeg,
    {
      ...FILM,
      narration: [{ text: "Nell comes too late.", voice: "v1", pause: 0 }],
      shots: [
        { id: "walk", place: "lane" },
        { id: "shop", place: "shop", on: "too late" },
      ],
    },
    join(out, "told"),
    out,
  );
  expect(plan.shots[1]!.from / 24).toBeCloseTo(1.5, 1);
  expect(measured.voice!.lufs).toBeGreaterThan(-25);
  expect(Math.abs(measured.mix!.lufs + 14)).toBeLessThan(0.5);
}, 30_000);
