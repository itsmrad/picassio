import { applyOps, emptyProject, Op } from "@picassio/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SourceFile } from "../src/preview/media.ts";
import { RATE } from "../src/preview/samples.ts";
import { Mixer, type Timing } from "../src/preview/sound.ts";

/** What the sound card was given, in seconds on its clock. */
let planned: { from: number; to: number; file: number }[] = [];
const now = () => performance.now() / 1000;

class FakeBuffer {
  readonly length: number;
  level = 0;
  constructor({ length }: { length: number }) {
    this.length = length;
  }
  copyToChannel(samples: Float32Array) {
    this.level = samples[samples.length >> 1]!;
  }
}
class FakeNode {
  private readonly buffer: FakeBuffer;
  private readonly entry = { from: 0, to: 0, file: 0 };
  constructor(_: unknown, { buffer }: { buffer: FakeBuffer }) {
    this.buffer = buffer;
  }
  connect() {}
  start(when: number) {
    const { length, level } = this.buffer;
    Object.assign(this.entry, { from: when, to: when + length / RATE, file: level * 4 });
    planned.push(this.entry);
  }
  stop(when: number) {
    this.entry.to = Math.min(this.entry.to, Math.max(this.entry.from, when));
  }
}
const nothing = () => {};
const gain = {
  value: 1,
  setValueAtTime: nothing,
  setTargetAtTime: nothing,
  linearRampToValueAtTime: nothing,
  cancelScheduledValues: nothing,
};
const context = {
  get currentTime() {
    return now();
  },
  createGain: () => ({ gain, connect: nothing, disconnect: nothing }),
} as unknown as AudioContext;

/** A file that can be told apart by its level. Its first read takes `slowMs`, and it ends at `goneMs`. */
const file = (number: number, { slowMs = 0, goneMs = 60_000 } = {}) =>
  ({
    async *sound(fromMs: number) {
      await new Promise((resolve) => setTimeout(resolve, slowMs));
      const samples = new Float32Array(RATE / 10).fill(number / 4);
      const buffer = { numberOfChannels: 1, getChannelData: () => samples };
      for (let atMs = Math.floor(fromMs / 100) * 100; atMs < goneMs; atMs += 100)
        yield { atMs, buffer: buffer as unknown as AudioBuffer };
      throw new Error("This part is gone");
    },
  }) as unknown as SourceFile;

beforeEach(() => {
  planned = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("AudioBuffer", FakeBuffer);
  vi.stubGlobal("AudioBufferSourceNode", FakeNode);
  vi.spyOn(console, "warn").mockImplementation(nothing);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([0, 300, 800])(
  "a part that is gone leaves no silence when the copy takes %s ms to read",
  async (slowMs) => {
    const asset = { id: "a", kind: "audio", name: "a", width: null, height: null, hasAudio: true };
    const clip = { type: "audio", id: "c", assetId: "a", startMs: 0, durationMs: 20_000, inMs: 0 };
    const track = { id: "t", kind: "audio", role: "music", name: "t", clips: [clip] };
    const ops = [
      { type: "asset.add", asset: { ...asset, durationMs: 60_000 } },
      { type: "track.add", track },
    ];
    const doc = applyOps(
      emptyProject(),
      ops.map((op) => Op.parse(op)),
    );
    let open = file(1, { goneMs: 3500 });
    const timing: Timing = { startMs: 0, startAt: null, rate: 1 };
    const files = { get: () => open, ready: () => Promise.resolve(open) };
    const mixer = new Mixer(context, timing, files);
    mixer.update(doc, 0, 20_000);
    await vi.advanceTimersByTimeAsync(20);
    open = file(2, { slowMs });
    const begin = now();
    timing.startAt = begin;
    while (now() - begin < 7) {
      mixer.update(doc, (now() - begin) * 1000, 20_000);
      await vi.advanceTimersByTimeAsync(100);
    }
    mixer.stop();

    const heard = planned.filter(({ from, to }) => to > from).sort((a, b) => a.from - b.from);
    expect(new Set(heard.map((block) => block.file))).toEqual(new Set([1, 2]));
    let end = heard[0]!.to;
    for (const { from, to, file } of heard.slice(1)) {
      expect(from - end, `silent before ${from - begin} s`).toBeLessThan(0.005);
      // Two of the same would be louder. The old one fades out while the new one begins.
      expect(end - from, `twice at ${from - begin} s, file ${file}`).toBeLessThan(0.035);
      end = Math.max(end, to);
    }
  },
);
