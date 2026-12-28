import type { ProjectDoc } from "@picassio/core";
import { EDGE_MS, runGain, type SoundRun, soundRuns } from "@picassio/render";
import { type SourceFile, signal } from "./media.ts";
import { earlierMs, Joined, RATE, type Samples, Stretched } from "./samples.ts";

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
const RETRY_MS = 3000;
const GAIN_STEP_MS = 5;
const BLOCK = RATE / 10;

/** Changes when other samples have to be read. Volume does not matter here. */
function keyOf({ clips, startMs, endMs }: SoundRun): string {
  const { id, assetId, inMs, speed } = clips[0]!;
  return [id, assetId, inMs, speed, startMs, endMs].join(" ");
}

/** Where the files are: `Files.media` is one. */
export interface Source {
  ready(assetId: string): Promise<SourceFile> | null;
  /** The one that is open now. */
  get(assetId: string): SourceFile | null;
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
  private readonly files: Source;
  private voices = new Map<string, Voice>();
  private closed = false;
  private doc: ProjectDoc | null = null;

  constructor(context: AudioContext, timing: Timing, files: Source) {
    this.context = context;
    this.timing = timing;
    this.files = files;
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
        .map((r) => [keyOf(r), r]),
    );
    for (const [key, voice] of this.voices) {
      if (wanted.has(key)) continue;
      voice.stop();
      this.voices.delete(key);
    }
    for (const [key, run] of wanted) {
      const { assetId } = run.clips[0]!;
      let voice = this.voices.get(key);
      const failedMs = voice ? performance.now() - voice.failedAt : -1;
      const open = failedMs >= 0 ? this.files.get(assetId) : null;
      // Its file may be there by now, for example when an upload has finished. Nobody has to wait
      // when another one is open, such as the copy once a part of it is gone.
      const silent = failedMs > RETRY_MS;
      if (silent) voice!.stop();
      if (!voice || silent || (open && open !== voice.file)) {
        const file = this.files.ready(assetId);
        if (!file) continue;
        const before = silent ? undefined : voice;
        voice = new Voice(this.context, this.out, this.timing, run, file, nowMs, endMs, before);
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
  run: SoundRun;
  readonly ready: Promise<void>;
  /** On the clock of the page. */
  failedAt = Number.POSITIVE_INFINITY;
  /** What it reads from, once that is open. */
  file: SourceFile | null = null;
  private readonly context: AudioContext;
  private readonly timing: Timing;
  private readonly gain: GainNode;
  private readonly nodes = new Set<AudioBufferSourceNode>();
  private readonly startMs: number;
  private readonly endMs: number;
  private sound: Samples | null = null;
  private closed = false;
  /** The one whose place this takes. What it has already read is heard until this one begins. */
  private before: Voice | undefined;
  /** Volume is planned up to here. */
  private planned: { ms: number; value: number } | null = null;

  constructor(
    context: AudioContext,
    out: AudioNode,
    timing: Timing,
    run: SoundRun,
    file: Promise<SourceFile>,
    fromMs: number,
    endMs: number,
    before?: Voice,
  ) {
    this.before = before;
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
        this.failedAt = performance.now();
        if (!this.closed) console.warn("A sound stopped playing", error);
      })
      .finally(resolve);
  }

  private async play(opening: Promise<SourceFile>, ready: () => void) {
    const { startMs, endMs, timing, context } = this;
    const { inMs, speed } = this.run.clips[0]!;
    const file = await opening;
    this.file = file;
    if (this.closed) return;
    const pace = speed * timing.rate;
    const fromMs = inMs + (startMs - this.run.startMs) * speed - earlierMs(pace);
    const opensMs = pace < 1 ? inMs : undefined;
    const joined = new Joined(file.sound(Math.max(0, fromMs)), fromMs, opensMs);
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
    this.before?.stop();
    this.before = undefined;
  }

  /** Plans the volume for the next moment. After an edit, everything planned is worked out again. */
  follow(doc: ProjectDoc, edited: boolean) {
    const { timing, run } = this;
    if (this.before) {
      this.before.run = run;
      this.before.follow(doc, edited);
    }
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
      const value = runGain(doc, run, from, this.endMs);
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
    // Exactly on the corners of the short fades, or two that cross would not add up.
    const corners = [run.startMs + EDGE_MS, this.endMs - EDGE_MS, this.endMs];
    for (let before = from; ; ) {
      const corner = corners.find((c) => c > before && c < before + step);
      const ms = corner ?? before + step;
      if (ms > until) break;
      const next = runGain(doc, run, ms, this.endMs);
      if (next === value) {
        steady = true;
      } else {
        if (steady) gain.setValueAtTime(value, heardAt(timing, before));
        gain.linearRampToValueAtTime(next, heardAt(timing, ms));
        steady = false;
      }
      value = next;
      this.planned = { ms, value };
      before = ms;
    }
  }

  stop() {
    this.closed = true;
    this.before?.stop();
    this.sound?.close();
    const now = this.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(0, now, 0.004);
    for (const node of this.nodes) node.stop(now + 0.03);
    setTimeout(() => this.gain.disconnect(), 100);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
