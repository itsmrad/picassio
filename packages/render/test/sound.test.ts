import { applyOps, emptyProject, findClip, Op, type OpInput } from "@picassio/core";
import { expect, it } from "vitest";
import { clipGain } from "../src/index.ts";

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
  const gain = gains([
    {
      type: "clip.add",
      trackId: "trk_captions",
      clip: {
        type: "caption",
        id: "cap",
        startMs: 12_000,
        durationMs: 1000,
        words: [{ text: "hello", startMs: 0, endMs: 900 }],
      },
    },
  ]);
  expect(gain("music", 12_500)).toBeCloseTo(10 ** (-14 / 20));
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
