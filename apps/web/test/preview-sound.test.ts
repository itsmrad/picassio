import { applyOps, emptyProject, Op, type OpInput } from "@picassio/core";
import { expect, test } from "vitest";
import { Joined, RATE, type Samples, type Stereo, Stretched } from "../src/preview/samples.ts";
import { soundRuns } from "../src/preview/sound.ts";

/** Stands in for decoded sound, which only a browser has. */
async function* pieces(sound: Float32Array, size: number, from = 0) {
  for (let at = from; at < sound.length; at += size) {
    const part = sound.slice(at, at + size);
    const buffer = { numberOfChannels: 1, getChannelData: () => part } as unknown as AudioBuffer;
    yield { atMs: (at / RATE) * 1000, buffer };
  }
}
async function readAll(samples: Samples, count = 4800): Promise<Float32Array> {
  const parts: Stereo[] = [];
  for (let part = await samples.read(count); part; part = await samples.read(count)) {
    parts.push(part);
    if (parts.length > 1000) throw new Error("It never ends");
  }
  const all = new Float32Array(parts.length * count);
  parts.forEach(([left], i) => void all.set(left, i * count));
  return all;
}
const tone = (hertz: number, seconds: number) =>
  Float32Array.from({ length: RATE * seconds }, (_, i) =>
    Math.sin((2 * Math.PI * hertz * i) / RATE),
  );

test("pieces are joined to the sample, from any place", async () => {
  const sound = tone(440, 1);
  const start = 12_345;
  const joined = await readAll(new Joined(pieces(sound, 1024, 11 * 1024), (start / RATE) * 1000));
  for (const i of [0, 1, 1000, 20_000, sound.length - start - 1]) {
    expect(joined[i]).toBeCloseTo(sound[start + i]!, 6);
  }
  expect(joined[sound.length - start + 10]).toBe(0);
});

test("a hole in the file becomes silence, and what follows stays in place", async () => {
  async function* holed() {
    yield* pieces(tone(440, 1).slice(0, 4800), 1024);
    yield* pieces(tone(440, 1), 1024, 9600);
  }
  const joined = await readAll(new Joined(holed(), 0));
  expect(joined[7000]).toBe(0);
  expect(joined[9700]).toBeCloseTo(tone(440, 1)[9700]!, 6);
});

test.each([0.5, 1.5, 2, 4])(
  "at %s times the speed the pitch and the length are right",
  async (speed) => {
    const sound = tone(330, 3);
    const fast = await readAll(new Stretched(new Joined(pieces(sound, 1024), 0), speed));
    const length = sound.length / speed;
    const middle = fast.subarray(length * 0.1, length * 0.9);
    let crossings = 0;
    for (let i = 1; i < middle.length; i++) if (middle[i - 1]! < 0 && middle[i]! >= 0) crossings++;
    expect(crossings / (middle.length / RATE)).toBeCloseTo(330, -1);
    // No gaps and no bumps: a steady tone stays steady.
    for (let at = 0; at + 480 < middle.length; at += 480) {
      const loudest = middle.subarray(at, at + 480).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      expect(loudest).toBeGreaterThan(0.9);
      expect(loudest).toBeLessThan(1.1);
    }
    expect(fast.length).toBeGreaterThanOrEqual(length);
    expect(fast.length).toBeLessThan(length + RATE / 2);
  },
);

test("the parts of a split clip are heard as one, and a jump in the file is not", () => {
  const clip = (id: string, startMs: number, inMs: number, extra = {}): OpInput => ({
    type: "clip.add",
    trackId: "trk_voice",
    clip: { type: "audio", id, assetId: "talk", startMs, durationMs: 1000, inMs, ...extra },
  });
  const asset = { id: "talk", kind: "audio" as const, name: "talk", durationMs: 60_000 };
  const doc = applyOps(
    emptyProject(),
    [
      {
        type: "asset.add" as const,
        asset: { ...asset, width: null, height: null, hasAudio: true },
      },
      clip("a", 0, 500),
      clip("b", 1000, 1500),
      clip("c", 2000, 9000),
      clip("d", 4000, 11_000, { muted: true }),
    ].map((op) => Op.parse(op)),
  );
  const runs = soundRuns(doc);
  expect(runs.map((r) => r.clips.map((c) => c.id).join())).toEqual(["a,b", "c"]);
});
