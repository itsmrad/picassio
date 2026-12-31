import { applyOps, emptyProject, findClip, Op, type OpInput } from "@picassio/core";
import { expect, it } from "vitest";
import { clipGain, runGain, soundRuns } from "../src/index.ts";

const sound = (id: string) =>
  ({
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
  }) satisfies OpInput;

/** Music for 20 seconds, with someone speaking from 5 to 8 seconds. */
function gains(extra: OpInput[] = []) {
  const ops: OpInput[] = [
    sound("m"),
    sound("v"),
    {
      type: "clip.add",
      trackId: "trk_music",
      clip: { type: "audio", id: "music", assetId: "m", startMs: 0, durationMs: 20_000 },
    },
    {
      type: "clip.add",
      trackId: "trk_voice",
      clip: { type: "audio", id: "voice", assetId: "v", startMs: 5000, durationMs: 3000 },
    },
    ...extra,
  ];
  const doc = applyOps(
    emptyProject(),
    ops.map((op) => Op.parse(op)),
  );
  return (id: string, timeMs: number) => clipGain(doc, findClip(doc, id)!.clip, timeMs);
}

/** A person on camera, for 20 seconds. */
const talker = (hasAudio = true): OpInput[] => [
  { type: "asset.add", asset: { ...sound("t").asset, kind: "video", hasAudio } },
  {
    type: "clip.add",
    trackId: "trk_main",
    clip: { type: "video", id: "talker", assetId: "t", startMs: 0, durationMs: 20_000 },
  },
];
const said = (id: string, startMs: number): OpInput => ({
  type: "clip.add",
  trackId: "trk_captions",
  clip: {
    ...{ type: "caption", id, startMs, durationMs: 1000 },
    words: [{ text: "hello", startMs: 0, endMs: 900 }],
  },
});

it("lowers music while someone speaks, and has it down when they start", () => {
  const gain = gains();
  const ducked = 10 ** (-14 / 20);
  expect(gain("music", 4800)).toBeCloseTo(1);
  expect(gain("music", 4900)).toBeLessThan(1);
  expect(gain("music", 4900)).toBeGreaterThan(ducked);
  expect(gain("music", 5000)).toBeCloseTo(ducked);
  expect(gain("music", 7999)).toBeCloseTo(ducked);
  expect(gain("music", 8500)).toBeCloseTo(1);
  expect(gain("voice", 6000)).toBe(1);
});

it("lowers music under captions, for people talking on camera", () => {
  const gain = gains([...talker(), said("cap", 12_000)]);
  expect(gain("music", 12_500)).toBeCloseTo(10 ** (-14 / 20));
});

it("leaves music alone under captions where nobody is heard", () => {
  const caption = said("cap", 12_000);
  expect(gains([caption])("music", 12_500)).toBe(1);
  expect(gains([...talker(false), caption])("music", 12_500)).toBe(1);
  const muted = { type: "clip.update", clipId: "talker", patch: { muted: true } } as const;
  expect(gains([...talker(), muted, caption])("music", 12_500)).toBe(1);
});

it("ignores a muted voice, and is silent for muted and finished clips", () => {
  const gain = gains([
    { type: "clip.update", clipId: "voice", patch: { muted: true } },
    {
      type: "clip.update",
      clipId: "music",
      patch: { gainDb: -6, fadeInMs: 1000, fadeOutMs: 2000 },
    },
    { type: "track.update", trackId: "trk_music", patch: { gainDb: -6 } },
  ]);
  const level = 10 ** (-12 / 20);
  expect(gain("music", 6000)).toBeCloseTo(level);
  expect(gain("music", 0)).toBe(0);
  expect(gain("music", 500)).toBeCloseTo(level * Math.SQRT1_2);
  expect(gain("music", 19_000)).toBeCloseTo(level * Math.SQRT1_2);
  expect(gain("music", 20_001)).toBe(0);
  expect(gain("voice", 6000)).toBe(0);
});

it("lowers music under the loudest need when many people speak, near and over each other", () => {
  const speech = Array.from({ length: 40 }, (_, i) => {
    return { startMs: i * 450, durationMs: 100 + ((i * 37) % 700) };
  });
  const words = [{ text: "hi", startMs: 0, endMs: 50 }];
  const gain = gains([
    ...talker(),
    { type: "clip.remove", clipIds: ["voice"] },
    ...speech.map((at, i): OpInput => {
      const clip = { id: `c${i}`, ...at };
      return i % 2
        ? { type: "clip.add", trackId: "trk_captions", clip: { ...clip, type: "caption", words } }
        : {
            type: "clip.add",
            trackId: "trk_voice",
            clip: { ...clip, type: "audio", assetId: "v" },
          };
    }),
  ]);
  const { attackMs, releaseMs, amountDb } = emptyProject().audio.ducking;
  for (let time = 0; time < 20_000; time += 13) {
    const needs = speech.map(({ startMs, durationMs }) => {
      const falling = (time - (startMs - attackMs)) / attackMs;
      const rising = (startMs + durationMs + releaseMs - time) / releaseMs;
      return Math.max(0, Math.min(1, falling, rising));
    });
    expect(gain("music", time)).toBeCloseTo(10 ** ((amountDb * Math.max(...needs)) / 20), 6);
  }
});

const pieces = (clips: Array<[id: string, startMs: number, inMs: number, extra?: object]>) =>
  applyOps(
    emptyProject(),
    [
      sound("a"),
      ...clips.map(
        ([id, startMs, inMs, extra]): OpInput => ({
          type: "clip.add",
          trackId: "trk_voice",
          clip: { type: "audio", id, assetId: "a", startMs, durationMs: 1000, inMs, ...extra },
        }),
      ),
    ].map((op) => Op.parse(op)),
  );

it("hears the parts of a split clip as one, and a jump in the file as two", () => {
  const doc = pieces([
    ["a", 0, 500],
    ["b", 1000, 1500],
    ["c", 2000, 9000],
    ["d", 4000, 11_000, { muted: true }],
  ]);
  expect(soundRuns(doc).map((r) => r.clips.map((c) => c.id).join())).toEqual(["a,b", "c"]);
});

it("fades a repeat into itself without a dip, and silence stays silent", () => {
  const doc = pieces([
    ["a", 0, 0],
    ["b", 1000, 0],
    ["c", 3000, 0],
  ]);
  const heard = (ms: number) => soundRuns(doc).reduce((sum, r) => sum + runGain(doc, r, ms), 0);
  for (let ms = 990; ms <= 1010; ms += 0.5) expect(heard(ms)).toBeCloseTo(1, 6);
  expect(heard(0)).toBe(0);
  expect(heard(2.5)).toBeCloseTo(0.5);
  expect(heard(1997.5)).toBeCloseTo(0.5);
  expect(heard(2000)).toBe(0);
  expect(heard(2500)).toBe(0);
});

it("fades a repeat before its end when the file has nothing more", () => {
  const doc = pieces([
    ["a", 0, 59_000],
    ["b", 1000, 0],
  ]);
  const [first] = soundRuns(doc);
  expect(first!.endMs).toBe(1000);
  expect(runGain(doc, first!, 997.5)).toBeCloseTo(0.5);
});

it("hears a file once the project knows that it has sound", () => {
  const known = pieces([["a", 0, 0]]);
  const [asset] = Object.values(known.assets);
  const told = (hasAudio: boolean) =>
    Op.parse({ type: "asset.add", asset: { ...asset, hasAudio } });
  const silent = applyOps(known, [told(false)]);
  expect(soundRuns(silent)).toHaveLength(0);
  expect(soundRuns(applyOps(silent, [told(true)]))).toHaveLength(1);
});
