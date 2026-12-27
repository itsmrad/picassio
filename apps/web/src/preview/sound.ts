import { clipEnd, isSourced, type ProjectDoc, type SourcedClip } from "@picassio/core";
import { clipGain } from "@picassio/render";
import { type SourceFile, signal } from "./media.ts";
import { Joined, RATE, type Samples, Stretched } from "./samples.ts";

/**
 * Plays the sound of a project through the browser. Everything is planned a moment ahead on the
 * audio clock, to the sample, so a busy page does not disturb it. Levels follow the same rules as
 * the export.
 */

/** Sound is handed over this long before it is heard. Long enough for a tab in the background. */
const AHEAD_S = 1.6;
/** Volume is planned less far, so that a change is heard soon. */
const GAIN_AHEAD_S = 1.3;
/** Files are opened this long before they are heard. */
const OPEN_AHEAD_MS = 3000;
const GAIN_STEP_MS = 5;
/** Where sound starts or stops it is faded this long, so that it does not click. */
const EDGE_MS = 5;
const BLOCK = RATE / 10;

/** Clips that play on in the same file without a jump. They are read, and heard, as one. */
export interface Run {
  key: string;
  clips: SourcedClip[];
  startMs: number;
  endMs: number;
}

const known = new WeakMap<ProjectDoc["tracks"], Run[]>();

export function soundRuns(doc: ProjectDoc): Run[] {
  const before = known.get(doc.tracks);
  if (before) return before;
  const runs: Run[] = [];
  for (const track of doc.tracks) {
    if (track.muted) continue;
    let open: Run | null = null;
    for (const clip of track.clips) {
      if (!isSourced(clip) || clip.muted || !doc.assets[clip.assetId]?.hasAudio) continue;
      const last = open?.clips.at(-1);
      if (open && last && playsOn(last, clip)) {
        open.clips.push(clip);
        open.endMs = clipEnd(clip);
      } else {
        open = { key: "", clips: [clip], startMs: clip.startMs, endMs: clipEnd(clip) };
        runs.push(open);
      }
    }
  }
  for (const run of runs) {
    const { assetId, inMs, speed } = run.clips[0]!;
    run.key = [assetId, inMs, speed, run.startMs, run.endMs].join(" ");
  }
  known.set(doc.tracks, runs);
  return runs;
}

/** Splitting a clip rounds to whole milliseconds, so the parts may be off by a little. */
const playsOn = (a: SourcedClip, b: SourcedClip) =>
  a.assetId === b.assetId &&
  a.speed === b.speed &&
  clipEnd(a) === b.startMs &&
  Math.abs(a.inMs + a.durationMs * a.speed - b.inMs) <= Math.max(1, b.speed) + 0.5;

function gainAt(doc: ProjectDoc, run: Run, ms: number, endMs: number): number {
  const edge = Math.min(1, (ms - run.startMs) / EDGE_MS, (endMs - ms) / EDGE_MS);
  if (edge <= 0) return 0;
  const clip = run.clips.find((c) => ms < clipEnd(c)) ?? run.clips.at(-1)!;
  return clipGain(doc, clip, ms) * edge;
}

/** Ties the timeline to the audio clock. `startAt` is set once everything needed at the start is here. */
export interface Timing {
  startMs: number;
  startAt: number | null;
  /** Timeline time that passes for each second heard, divided by a second. */
  rate: number;
}
const heardAt = (t: Timing, ms: number) => t.startAt! + (ms - t.startMs) / 1000 / t.rate;

export class Mixer {
  private readonly context: AudioContext;
  private readonly out: GainNode;
  private readonly timing: Timing;
  private readonly fileOf: (assetId: string) => Promise<SourceFile>;
  private voices = new Map<string, Voice>();
  private closed = false;
  private doc: ProjectDoc | null = null;

  constructor(
    context: AudioContext,
    timing: Timing,
    fileOf: (assetId: string) => Promise<SourceFile>,
  ) {
    this.context = context;
    this.timing = timing;
    this.fileOf = fileOf;
    this.out = context.createGain();
    this.out.connect(context.destination);
  }

  /** Call often, and with the new project right after an edit. */
  update(doc: ProjectDoc, nowMs: number, endMs: number) {
    if (this.closed) return;
    const edited = doc !== this.doc;
    this.doc = doc;
    this.out.gain.value = 10 ** (doc.audio.masterGainDb / 20);
    const wanted = new Map(
      soundRuns(doc)
        .filter((r) => r.endMs > nowMs && r.startMs < Math.min(endMs, nowMs + OPEN_AHEAD_MS))
        .map((r) => [r.key, r]),
    );
    for (const [key, voice] of this.voices) {
      if (wanted.has(key)) continue;
      voice.stop();
      this.voices.delete(key);
    }
    for (const [key, run] of wanted) {
      let voice = this.voices.get(key);
      if (!voice) {
        const file = this.fileOf(run.clips[0]!.assetId);
        voice = new Voice(this.context, this.out, this.timing, run, file, nowMs, endMs);
        this.voices.set(key, voice);
      }
      voice.run = run;
      if (this.timing.startAt !== null) voice.follow(doc, edited);
    }
  }

  /** Resolves when everything that sounds first is ready to be heard. */
  async ready() {
    await Promise.all([...this.voices.values()].map((v) => v.ready));
  }

  stop() {
    this.closed = true;
    for (const voice of this.voices.values()) voice.stop();
    this.voices.clear();
    setTimeout(() => this.out.disconnect(), 200);
  }
}

class Voice {
  run: Run;
  readonly ready: Promise<void>;
  private readonly context: AudioContext;
  private readonly timing: Timing;
  private readonly gain: GainNode;
  private readonly nodes = new Set<AudioBufferSourceNode>();
  private readonly startMs: number;
  private readonly endMs: number;
  private sound: Samples | null = null;
  private closed = false;
  /** Volume is planned up to here. */
  private planned: { ms: number; value: number } | null = null;

  constructor(
    context: AudioContext,
    out: AudioNode,
    timing: Timing,
    run: Run,
    file: Promise<SourceFile>,
    fromMs: number,
    endMs: number,
  ) {
    this.context = context;
    this.timing = timing;
    this.run = run;
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    this.startMs = Math.max(fromMs, run.startMs);
    this.endMs = Math.min(endMs, run.endMs);
    const { promise, resolve } = signal();
    this.ready = promise;
    this.play(file, resolve)
      .catch((error) => {
        if (!this.closed) console.warn("A sound stopped playing", error);
      })
      .finally(resolve);
  }

  private async play(opening: Promise<SourceFile>, ready: () => void) {
    const { startMs, endMs, timing, context } = this;
    const { inMs, speed } = this.run.clips[0]!;
    const file = await opening;
    if (this.closed) return;
    const fromMs = inMs + (startMs - this.run.startMs) * speed;
    const joined = new Joined(file.sound(fromMs), fromMs);
    const pace = speed * timing.rate;
    this.sound = pace === 1 ? joined : new Stretched(joined, pace);
    const count = Math.round(((endMs - startMs) / 1000 / timing.rate) * RATE);

    let block = await this.sound.read(BLOCK);
    ready();
    for (let at = 0; block && at < count && !this.closed; at += BLOCK) {
      while (timing.startAt === null && !this.closed) await sleep(5);
      const when = () => heardAt(timing, startMs) + at / RATE;
      while (when() - context.currentTime > AHEAD_S && !this.closed) await sleep(100);
      if (this.closed) return;
      this.schedule(block, when(), Math.min(BLOCK, count - at));
      block = await this.sound.read(BLOCK);
    }
    this.sound.close();
  }

  private schedule([left, right]: [Float32Array, Float32Array], when: number, length: number) {
    const { context } = this;
    // Too late for the start of it: play the rest in its right place.
    const late = Math.max(0, Math.ceil((context.currentTime + 0.005 - when) * RATE));
    if (late >= length) return;
    const buffer = new AudioBuffer({
      length: length - late,
      sampleRate: RATE,
      numberOfChannels: 2,
    });
    buffer.copyToChannel(left.subarray(late, length) as Float32Array<ArrayBuffer>, 0);
    buffer.copyToChannel(right.subarray(late, length) as Float32Array<ArrayBuffer>, 1);
    const node = new AudioBufferSourceNode(context, { buffer });
    node.connect(this.gain);
    node.start(when + late / RATE);
    this.nodes.add(node);
    node.onended = () => this.nodes.delete(node);
  }

  /** Plans the volume for the next moment. After an edit, everything planned is worked out again. */
  follow(doc: ProjectDoc, edited: boolean) {
    const { timing, run } = this;
    const { gain } = this.gain;
    const nowMs =
      timing.startMs + (this.context.currentTime - timing.startAt!) * 1000 * timing.rate;
    if (this.planned && edited) {
      gain.cancelScheduledValues(this.context.currentTime);
      this.planned = null;
    }
    const until = Math.min(this.endMs, nowMs + GAIN_AHEAD_S * 1000 * timing.rate);
    const step = GAIN_STEP_MS * timing.rate;
    let from = this.planned?.ms;
    if (from === undefined) {
      from = Math.max(this.startMs, nowMs);
      const value = gainAt(doc, run, from, this.endMs);
      const when = Math.max(this.context.currentTime, heardAt(timing, from));
      if (from === run.startMs) {
        gain.setValueAtTime(value, when);
      } else {
        // In the middle of a sound: slide there, and let that settle before drawing lines from it.
        gain.setTargetAtTime(value, when, 0.003);
        from += 15 * timing.rate;
      }
      this.planned = { ms: from, value };
    }
    let { value } = this.planned!;
    let steady = true;
    for (let ms = from + step; ms <= until; ms += step) {
      const next = gainAt(doc, run, ms, this.endMs);
      if (next === value) {
        steady = true;
      } else {
        if (steady) gain.setValueAtTime(value, heardAt(timing, ms - step));
        gain.linearRampToValueAtTime(next, heardAt(timing, ms));
        steady = false;
      }
      value = next;
      this.planned = { ms, value };
    }
  }

  stop() {
    this.closed = true;
    this.sound?.close();
    const now = this.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(0, now, 0.004);
    for (const node of this.nodes) node.stop(now + 0.03);
    setTimeout(() => this.gain.disconnect(), 100);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
