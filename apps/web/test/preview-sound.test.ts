import { expect, test } from "vitest";
import {
  earlierMs,
  Joined,
  RATE,
  type Samples,
  type Stereo,
  Stretched,
} from "../src/preview/samples.ts";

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

test("a slowed sound lets nothing in from before the cut", async () => {
  // Loud until the cut at one second, quiet after it.
  const sound = tone(440, 2).map((v, i) => (i < RATE ? v : v * 0.1));
  const speed = 0.25;
  const from = 1000 - earlierMs(speed);
  const joined = new Joined(pieces(sound, 1024), from, 1000);
  const played = await readAll(new Stretched(joined, speed));
  expect(Math.max(...played.subarray(0, RATE).map(Math.abs))).toBeLessThan(0.12);
  expect(Math.max(...played.subarray(RATE / 2, RATE).map(Math.abs))).toBeGreaterThan(0.09);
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

test.each([0.25, 0.5, 0.75, 1.25, 1.5, 2])(
  "at %s times the speed a sound comes when its picture does",
  async (speed) => {
    // Bursts of noise of 10 ms, at uneven distances.
    const bursts = Array.from(
      { length: 24 },
      (_, i) => 0.3 + i * 0.37 * Math.max(1, speed) + (i % 5) * 0.013,
    );
    const sound = new Float32Array(RATE * 20);
    let seed = 1;
    for (const at of bursts) {
      for (let i = 0; i < RATE / 100; i++) {
        seed = (seed * 16_807) % 2_147_483_647;
        sound[Math.round(at * RATE) + i] = seed / 1_073_741_824 - 1;
      }
    }
    const from = -earlierMs(speed);
    const played = await readAll(new Stretched(new Joined(pieces(sound, 1024), from), speed));
    const off = bursts.map((at) => {
      const middle = ((at + 0.005) / speed) * RATE;
      let [weight, sum] = [0, 0];
      for (let i = Math.round(middle - RATE * 0.12); i < middle + RATE * 0.12; i++) {
        const power = (played[i] ?? 0) ** 2;
        weight += power;
        sum += power * (i - middle);
      }
      return (sum / weight / RATE) * 1000;
    });
    const average = off.reduce((a, b) => a + b, 0) / off.length;
    expect(Math.abs(average)).toBeLessThan(20);
  },
);

// Files are read in pieces of 200 ms. These end just before one does, so nothing follows the last.
test.each([1984, 2184])("a slowed file of %s ms is heard to its end", async (lengthMs) => {
  const speed = 0.25;
  const sound = tone(440, lengthMs / 1000);
  const joined = new Joined(pieces(sound, 1024), -earlierMs(speed));
  const played = await readAll(new Stretched(joined, speed));
  const endsAt = played.findLastIndex((v) => Math.abs(v) > 0.3) / (RATE / 1000);
  expect(endsAt).toBeGreaterThan(lengthMs / speed - 20);
  expect(endsAt).toBeLessThan(lengthMs / speed + 100);
});
