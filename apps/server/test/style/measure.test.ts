import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Ffmpeg } from "../../src/media/ffmpeg.ts";
import { type Analysis, analyse } from "../../src/style/analyse.ts";
import type { FieldKey, FieldValue } from "../../src/style/fields.ts";
import { fromHex } from "../../src/style/measure/color.ts";
import { readEasing } from "../../src/style/measure/motion.ts";
import { planSpans } from "../../src/style/measure/scan.ts";
import { colorDistance } from "../../src/style/measure/text.ts";
import { CALM, FAST, FFMPEG, FFPROBE, INK, makeReference, type Plan, words } from "./references.ts";

const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });
let dir: string;
let [fast, calm, ink] = [] as unknown as [Analysis, Analysis, Analysis];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-style-"));
  const look = async (name: string, plan: Plan) => {
    const said = words(plan);
    const path = await makeReference(dir, name, plan);
    return analyse(path, { ffmpeg, ...(said.length && { transcribe: async () => said }) });
  };
  [fast, calm, ink] = await Promise.all([look("fast", FAST), look("calm", CALM), look("ink", INK)]);
}, 180_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const value = <K extends FieldKey>(a: Analysis, key: K) => a.measures[key]?.value as FieldValue<K>;
const near = (hex: string | null | undefined, to: string, within = 60) =>
  expect(colorDistance(fromHex(hex!), fromHex(to))).toBeLessThan(within);

describe("a fast video with punch-ins and captions", () => {
  test("finds every cut, and the pace", () => {
    expect(fast.shots.map((s) => s.startMs)).toEqual(FAST.shots.map((_, i) => i * 1000));
    expect(value(fast, "pace.shotMs")).toBeCloseTo(1000, -2);
    expect(value(fast, "cuts.mix")).toEqual({ cut: 1 });
    expect(value(fast, "hook.cuts")).toBe(2);
  });
  test("tells punch-ins from new scenes", () => {
    // 6 of the 12 shots are 1.3 times closer than the one before.
    expect(value(fast, "zoom.punchesPerMin")).toBeCloseTo(30, 0);
    expect(value(fast, "zoom.punchScale")).toBeCloseTo(1.3, 1);
    expect(value(fast, "zoom.driftShare")).toBe(0);
  });
  test("reads the caption style", () => {
    expect(value(fast, "captions.on")).toBe(true);
    expect(value(fast, "captions.y")).toBeCloseTo(0.66, 1);
    expect(value(fast, "captions.wordsPerCue")).toBe(3);
    expect(value(fast, "captions.uppercase")).toBe(true);
    expect(value(fast, "captions.highlight")).toBe("color");
    expect(value(fast, "captions.outline")).toBe("#000000");
    near(value(fast, "captions.color"), "#ffffff");
    near(value(fast, "captions.highlightColor"), "#ffd84d");
  });
  test("hears the music and the cuts on its beat", () => {
    expect(value(fast, "music.bpm")).toBeCloseTo(120, 0);
    expect(value(fast, "pace.onBeat")).toBeGreaterThan(0.8);
    expect(value(fast, "voice.wordsPerMin")).toBeCloseTo(143, -1);
  });
});

describe("a calm video with fades and slow zooms", () => {
  test("finds fades and their length", () => {
    expect(calm.shots).toHaveLength(4);
    expect(value(calm, "cuts.mix")).toEqual({ crossfade: 1 });
    expect(Math.abs(value(calm, "cuts.transitionMs") - 800)).toBeLessThan(250);
  });
  test("measures the slow zoom", () => {
    expect(value(calm, "zoom.driftShare")).toBeGreaterThan(0.7);
    expect(Math.abs(value(calm, "zoom.drift") - 2)).toBeLessThan(0.8);
    expect(value(calm, "zoom.punchesPerMin")).toBe(0);
  });
  test("sees no captions in a picture without any", () => {
    expect(value(calm, "captions.on")).toBe(false);
    expect(value(calm, "text.perMin")).toBeLessThan(5);
  });
  test("hears slow music that dips under speech", () => {
    expect(value(calm, "music.bpm")).toBeCloseTo(76, 0);
    expect(Math.abs(value(calm, "music.duckDb") - 10)).toBeLessThan(4);
    expect(calm.measures["voice.pauseMs"]!.confidence).toBeLessThan(0.5);
  });
});

describe("an outlined cartoon", () => {
  test("knows it is drawn, how, and how often the drawing changes", () => {
    expect(value(ink, "look.kind")).toBe("animated");
    expect(value(ink, "look.fill")).toBe("flat");
    expect(value(ink, "look.background")).toBe("plain");
    expect(Math.abs(value(ink, "look.lineWeight") - 0.0133)).toBeLessThan(0.002);
    expect(value(ink, "look.drawingsPerSecond")).toBeCloseTo(12, 0);
    near(value(ink, "look.lineColor"), "#161418", 30);
    near(value(ink, "color.palette")[0], "#f0e8d6", 20);
  });
});

test("tells the three apart by colour", () => {
  expect(value(fast, "color.warmth")).toBeGreaterThan(0.1);
  expect(value(calm, "color.warmth")).toBeLessThan(-0.05);
  expect(value(fast, "color.saturation")).toBeGreaterThan(value(calm, "color.saturation") + 0.05);
  expect(value(calm, "color.grain")).toBeGreaterThan(value(ink, "color.grain") + 0.2);
  expect(value(fast, "look.kind")).toBe("filmed");
  expect(value(calm, "look.kind")).toBe("filmed");
});

test("every piece of evidence is inside the video", () => {
  for (const a of [fast, calm, ink]) {
    const times = Object.values(a.measures).flatMap((m) => m.evidence.map((e) => e.atMs));
    expect(times.length).toBeGreaterThan(10);
    for (const t of times) expect(t >= 0 && t <= a.durationMs).toBe(true);
    expect(a.thumbnails.length).toBeGreaterThan(8);
  }
});

test("finds other transitions, and is not fooled by a flash or a moving camera", async () => {
  const path = await makeReference(dir, "mixed", {
    ...FAST,
    captions: undefined,
    speech: undefined,
    transitionMs: 500,
    shots: [
      { seconds: 1.6, scene: 60 },
      { seconds: 1.6, scene: 61, opensWith: "fadeBlack" },
      { seconds: 1.6, scene: 62, opensWith: "slideLeft" },
      { seconds: 1.6, scene: 63, opensWith: "wipe" },
      { seconds: 2, scene: 64, drift: 25 },
    ],
  });
  const { shots } = await analyse(path, { ffmpeg });
  expect(shots.map((s) => s.opensWith)).toEqual(["start", "fadeBlack", "slideLeft", "wipe", "cut"]);
}, 60_000);

test("a video without sound still gets a result", async () => {
  const silent = join(dir, "silent.mp4");
  await ffmpeg.run(["-i", join(dir, "ink.mp4"), "-an", "-c:v", "copy", silent]);
  const result = await analyse(silent, { ffmpeg });
  expect(result.measures["music.on"]!.value).toBe(false);
  expect(result.notes[0]).toContain("no sound");
}, 60_000);

test("long videos are read in pieces that stay inside them", () => {
  const hour = 3_600_000;
  const spans = planSpans(hour);
  expect(spans[0]).toEqual({ startMs: 0, lengthMs: 60_000 });
  expect(spans.reduce((t, s) => t + s.lengthMs, 0)).toBeLessThan(300_001);
  expect(spans.at(-1)!.startMs + spans.at(-1)!.lengthMs).toBeLessThanOrEqual(hour);
});

test("names the curve of a movement", () => {
  const curve = (f: (t: number) => number) => Array.from({ length: 13 }, (_, i) => f(i / 12));
  expect(readEasing(curve((t) => t))).toBe("linear");
  expect(readEasing(curve((t) => 1 - (1 - t) ** 3))).toBe("out");
  expect(readEasing(curve((t) => t ** 3))).toBe("in");
  expect(readEasing(curve((t) => (1 - Math.cos(Math.PI * t)) / 2))).toBe("inOut");
  expect(readEasing(curve((t) => (t < 0.6 ? t * 2 : 1 + (1 - t) * 0.5)))).toBe("spring");
});
