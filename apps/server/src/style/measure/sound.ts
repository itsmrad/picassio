import type { TranscriptWord } from "@picassio/core";
import { type Ffmpeg, FROM_ZERO } from "../../media/ffmpeg.ts";
import { breathe } from "./breathe.ts";
import { clamp, mean, median, quantile } from "./numbers.ts";

/** Speech rhythm, music tempo, and levels. */

const RATE = 22_050;
const LONGEST_SECONDS = 600;
const HOP = 256;
const WINDOW = 1024;
/** Loudness curve: one value every 20 ms. */
const STEP_MS = 20;

export type Range = [startMs: number, endMs: number];
export interface SoundStats {
  loudness: number;
  range: number;
  speech: {
    /** false: speech was guessed from the loudness, without a transcript. */
    exact: boolean;
    ranges: Range[];
    share: number;
    wordsPerMin: number | null;
    pauseMs: number | null;
    longPauseMs: number | null;
    startsAtMs: number | null;
  };
  music: {
    on: boolean;
    sure: number;
    bpm: number | null;
    /** 0 when another tempo fits as well, 1 when none comes close. */
    bpmSure: number;
    /** How regular the beat is, 0 to 1. */
    beat: number;
    underVoiceDb: number | null;
    duckDb: number | null;
  };
  /** Distance from a moment to the nearest beat, or null without a clear beat. */
  offBeatMs(atMs: number): number | null;
  /** Whether something loud and short happens right at this moment. */
  hitAt(atMs: number): boolean;
}

export async function readSound(
  ffmpeg: Ffmpeg,
  path: string,
  words: TranscriptWord[] | null,
  signal?: AbortSignal,
): Promise<SoundStats> {
  const [samples, level] = await Promise.all([
    decode(ffmpeg, path, signal),
    ffmpeg.loudness(path, { signal }),
  ]);
  const curve = levels(samples);
  const onsets = await onsetCurve(samples);
  const tempo = await findTempo(onsets);
  const ranges = words ? joinWords(words) : guessSpeech(samples);
  const totalMs = (samples.length / RATE) * 1000;
  const speech = describeSpeech(ranges, words, totalMs);
  const music = describeMusic(curve, ranges, tempo, totalMs);
  const loudHit = quantile(localPeaks(onsets), 0.95) * 1.6;
  const at = (ms: number) => Math.round((ms / 1000) * (RATE / HOP));
  return {
    loudness: Math.max(-70, level.lufs),
    range: Math.max(0, level.rangeLu),
    speech,
    music,
    offBeatMs: (ms) => (music.bpm ? offBeat(onsets, at(ms), music.bpm) : null),
    hitAt: (ms) => {
      const near = onsets.slice(Math.max(0, at(ms) - 5), at(ms) + 8);
      return near.length > 0 && Math.max(...near) > loudHit;
    },
  };
}

/** Mono samples at `RATE`. */
export async function decode(
  ffmpeg: Ffmpeg,
  path: string,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const { stdout } = await ffmpeg.run(
    [
      ...["-t", String(LONGEST_SECONDS), "-i", path, "-map", "0:a:0", "-af", FROM_ZERO],
      ...["-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"],
    ],
    { signal },
  );
  const { buffer, byteOffset, length } = stdout;
  return new Float32Array(buffer.slice(byteOffset, byteOffset + (length & ~3)));
}

/** Level in dB, every 20 ms. */
function levels(samples: Float32Array): Float64Array {
  const size = Math.round((RATE * STEP_MS) / 1000);
  const out = new Float64Array(Math.floor(samples.length / size));
  for (let i = 0; i < out.length; i++) {
    let power = 0;
    for (let j = i * size; j < (i + 1) * size; j++) power += samples[j]! ** 2;
    out[i] = 10 * Math.log10(power / size + 1e-10);
  }
  return out;
}

/** Median level of the speech, or of everything when nobody speaks. */
export function usualLevel(samples: Float32Array, words: TranscriptWord[] | null): number | null {
  const curve = levels(samples);
  const ranges = words ? joinWords(words) : [];
  const spoken = ranges.flatMap(([a, b]) => [...curve.subarray(a / STEP_MS, b / STEP_MS)]);
  const heard = spoken.length ? spoken : [...curve].filter((db) => db > -60);
  return heard.length ? median(heard) : null;
}

// Speech --------------------------------------------------------------------------------------

const joinWords = (words: TranscriptWord[]): Range[] =>
  join(
    words.map((w): Range => [w.startMs, w.endMs]),
    120,
  );

function join(ranges: Range[], gapMs: number): Range[] {
  const joined: Range[] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last && start - last[1] <= gapMs) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
}

/**
 * Without a transcript: where the band of the voice is clearly louder than the rest of the video.
 * shortcut: singing and loud effects count as speech, until a transcript is always there.
 */
function guessSpeech(samples: Float32Array): Range[] {
  const band = new Float32Array(samples.length);
  // One-pole filters keep roughly 250 Hz to 3500 Hz.
  const [low, high] = [
    1 - Math.exp((-2 * Math.PI * 250) / RATE),
    1 - Math.exp((-2 * Math.PI * 3500) / RATE),
  ];
  let [slow, fast] = [0, 0];
  for (let i = 0; i < samples.length; i++) {
    fast += high * (samples[i]! - fast);
    slow += low * (fast - slow);
    band[i] = fast - slow;
  }
  const curve = levels(band);
  const [floor, top] = [quantile(curve, 0.05), quantile(curve, 0.95)];
  if (top - floor < 9) return [];
  const line = floor + (top - floor) * 0.55;
  const loud: Range[] = [];
  for (let i = 0; i < curve.length; i++) {
    if (curve[i]! > line) loud.push([i * STEP_MS, (i + 1) * STEP_MS]);
  }
  return join(loud, 160).filter(([a, b]) => b - a >= 120);
}

function describeSpeech(
  ranges: Range[],
  words: TranscriptWord[] | null,
  totalMs: number,
): SoundStats["speech"] {
  const spoken = ranges.reduce((total, [a, b]) => total + b - a, 0);
  const pauses = ranges
    .slice(1)
    .map(([start], i) => start - ranges[i]![1])
    .filter((p) => p >= 150);
  return {
    exact: words !== null,
    ranges,
    share: totalMs ? clamp(spoken / totalMs) : 0,
    wordsPerMin: words && words.length > 5 && spoken ? (words.length * 60_000) / spoken : null,
    pauseMs: pauses.length >= 2 ? median(pauses) : null,
    longPauseMs: pauses.length >= 2 ? quantile(pauses, 0.9) : null,
    startsAtMs: ranges[0]?.[0] ?? null,
  };
}

// Music ---------------------------------------------------------------------------------------

function describeMusic(
  curve: Float64Array,
  speech: Range[],
  tempo: Tempo | null,
  totalMs: number,
): SoundStats["music"] {
  const slice = (from: number, to: number) =>
    Array.from(curve.subarray(Math.max(0, from / STEP_MS), Math.max(0, to / STEP_MS)));
  const edges: Range[] = [[0, 0], ...speech, [totalMs, totalMs]];
  const gaps = edges
    .slice(1)
    .map(([start], i): Range => [edges[i]![1] + 60, start - 60])
    .filter(([a, b]) => b - a >= 60);
  const between = gaps.flatMap(([a, b]) => slice(a, b));
  const voice = speech.flatMap(([a, b]) => slice(a, b));
  const beat = clamp(tempo?.strength ?? 0);
  const bed = between.length >= 10 ? median(between) : null;
  // Something steady keeps sounding between the words.
  const sounding = bed !== null && bed > -52;
  const on = sounding && (beat > 0.12 || quantile(between, 0.2) > -50);
  const result = { on, sure: on ? 0.5 + beat / 2 : 0.6, beat, bpmSure: tempo?.sure ?? 0 };
  if (!on) return { ...result, bpm: null, underVoiceDb: null, duckDb: null };

  // Short pauses end before lowered music comes back up; long ones show its full level.
  const lowered = gaps.flatMap(([a, b]) =>
    a > 60 && b < totalMs - 60 ? slice(a, Math.min(b, a + 260)) : [],
  );
  const full = gaps.flatMap(([a, b]) => (b - a > 1500 ? slice(a + 1000, b) : []));
  const loweredLevel = lowered.length >= 8 ? median(lowered) : null;
  return {
    ...result,
    bpm: tempo && beat > 0.12 ? tempo.bpm : null,
    underVoiceDb:
      voice.length && loweredLevel !== null ? Math.max(0, median(voice) - loweredLevel) : null,
    duckDb:
      full.length >= 25 && loweredLevel !== null ? Math.max(0, median(full) - loweredLevel) : null,
  };
}

/** For each length `2 * half`, the turn of step k is at `half + k`. */
const turns = (of: (angle: number) => number) => {
  const all = new Float64Array(WINDOW);
  for (let half = 1; half < WINDOW; half *= 2)
    for (let k = 0; k < half; k++) all[half + k] = of((-2 * Math.PI * k) / (2 * half));
  return all;
};
const [COS, SIN] = [turns(Math.cos), turns(Math.sin)];
const HANN = Float64Array.from(
  { length: WINDOW },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
);

/** How strongly new sound starts in each short window. Drums count most, voices least. */
export async function onsetCurve(samples: Float32Array): Promise<Float32Array> {
  const frames = Math.max(0, Math.floor((samples.length - WINDOW) / HOP));
  const out = new Float32Array(frames);
  const bins = WINDOW / 2;
  const [re, im] = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
  let before = new Float32Array(bins);
  let now = new Float32Array(bins);
  const hz = RATE / WINDOW;
  for (let f = 0; f < frames; f++) {
    await breathe();
    for (let i = 0; i < WINDOW; i++) {
      re[i] = samples[f * HOP + i]! * HANN[i]!;
      im[i] = 0;
    }
    transform(re, im);
    let rise = 0;
    for (let b = 1; b < bins; b++) {
      now[b] = Math.log1p(50 * Math.sqrt(re[b]! ** 2 + im[b]! ** 2));
      const up = now[b]! - before[b]!;
      const weight = b * hz < 200 ? 6 : b * hz > 5000 ? 1 : 0.25;
      if (up > 0 && f > 0) rise += up * weight;
    }
    out[f] = rise;
    [before, now] = [now, before];
  }
  return out;
}

/** In-place fast Fourier transform. The length must be a power of two. */
function transform(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    // Whole blocks in the order they lie in memory, with the turns worked out once.
    for (let from = 0; from < n; from += size) {
      for (let k = 0; k < half; k++) {
        const [i, j] = [from + k, from + k + half];
        const wr = COS[half + k]!;
        const wi = SIN[half + k]!;
        const tr = re[j]! * wr - im[j]! * wi;
        const ti = re[j]! * wi + im[j]! * wr;
        re[j] = re[i]! - tr;
        im[j] = im[i]! - ti;
        re[i]! += tr;
        im[i]! += ti;
      }
    }
  }
}

function localPeaks(curve: Float32Array): number[] {
  const peaks: number[] = [];
  for (let i = 1; i + 1 < curve.length; i++) {
    if (curve[i]! > curve[i - 1]! && curve[i]! >= curve[i + 1]!) peaks.push(curve[i]!);
  }
  return peaks;
}

export interface Tempo {
  bpm: number;
  /** How regular the beat is. */
  strength: number;
  /** 1: nothing else fits. 0: another tempo fits as well. Half and double count as the same. */
  sure: number;
}

export async function findTempo(onsets: Float32Array): Promise<Tempo | null> {
  if (onsets.length < 400) return null;
  const perSecond = RATE / HOP;
  // Taking away the local average leaves the beats, not the loud passages.
  const reach = Math.round(perSecond / 2);
  const flat = new Float32Array(onsets.length);
  let total = 0;
  for (let i = 0; i < Math.min(reach, onsets.length); i++) total += onsets[i]!;
  for (let i = 0; i < onsets.length; i++) {
    total += (onsets[i + reach] ?? 0) - (onsets[i - reach - 1] ?? 0);
    flat[i] = onsets[i]! - total / (2 * reach + 1);
  }
  // Beats fall between two windows. A little blur lets them meet all the same.
  const soft = flat.map((v, i) => v + 0.6 * ((flat[i - 1] ?? 0) + (flat[i + 1] ?? 0)));
  const longest = Math.min(Math.round(perSecond * 7), Math.floor(soft.length / 2));
  const echo = new Float64Array(longest + 2);
  for (let lag = 0; lag < echo.length; lag++) {
    await breathe();
    for (let i = 0; i + lag < soft.length; i++) echo[lag]! += soft[i]! * soft[i + lag]!;
    echo[lag]! /= soft.length - lag;
  }
  if (echo[0]! <= 0) return null;
  const at = (lag: number) => {
    const low = Math.floor(lag);
    return (echo[low]! + (echo[low + 1]! - echo[low]!) * (lag - low)) / echo[0]!;
  };
  const tempos: Array<{ bpm: number; fit: number; score: number; strength: number }> = [];
  for (let bpm = 60; bpm <= 190; bpm += 0.25) {
    const period = (60 / bpm) * perSecond;
    const echoes: number[] = [];
    for (let k = 1; k * period < longest && k <= 8; k++) echoes.push(at(k * period));
    const strength = mean(echoes);
    // Music also moves in halves and quarters of a beat, and repeats after four. A tempo that only
    // fits every third half of a beat has nothing at some of these.
    const bar = 4 * period < longest ? at(4 * period) : 0;
    const fit = Math.max(0, strength + 0.35 * at(period / 2) + 0.15 * at(period / 4) + 0.3 * bar);
    // Half and double tempo fit almost as well; most people tap near 110.
    const score = fit * Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.8) ** 2);
    tempos.push({ bpm, fit, score, strength });
  }
  const best = tempos.reduce((a, b) => (b.score > a.score ? b : a));
  const others = tempos.filter(({ bpm }) =>
    [0.5, 1, 2].every((times) => Math.abs(bpm / best.bpm / times - 1) > 0.04),
  );
  // By how well it fits alone: what people usually tap says nothing about this piece.
  const second = Math.max(0, ...others.map((t) => t.fit));
  const sure = best.fit > 0 ? clamp((1 - second / best.fit) * 3) : 0;
  return { bpm: best.bpm, strength: best.strength, sure };
}

/** Times of the beats in a piece of music, or none without a clear beat. */
export async function findBeats(samples: Float32Array): Promise<number[]> {
  const onsets = await onsetCurve(samples);
  const tempo = await findTempo(onsets);
  if (!tempo || tempo.strength < 0.12) return [];
  const period = ((60 / tempo.bpm) * RATE) / HOP;
  const beats: number[] = [];
  // Each beat is looked for near where the last one says it should be, so small errors do not grow.
  let at = Math.max(0, strongest(onsets, 0, period));
  while (at < onsets.length) {
    beats.push(Math.round((at * HOP * 1000) / RATE));
    const next = at + period;
    const slack = period * 0.08;
    const heard = strongest(onsets, next - slack, next + slack);
    at = next + (heard - next) * 0.3;
  }
  return beats;
}

function strongest(onsets: Float32Array, from: number, to: number): number {
  let best = Math.round(from);
  for (let i = best; i <= to; i++) if ((onsets[i] ?? 0) > (onsets[best] ?? 0)) best = i;
  return best;
}

/** Finds the beat in the seconds around a moment, so a slightly wrong tempo does not add up. */
function offBeat(onsets: Float32Array, frame: number, bpm: number): number {
  const perSecond = RATE / HOP;
  const period = (60 / bpm) * perSecond;
  let best = { score: -1, phase: 0 };
  for (let phase = -period / 2; phase < period / 2; phase += 0.5) {
    let score = 0;
    for (let k = -6; k <= 6; k++) {
      const i = Math.round(frame + phase + k * period);
      score += (onsets[i] ?? 0) + 0.5 * ((onsets[i - 1] ?? 0) + (onsets[i + 1] ?? 0));
    }
    if (score > best.score) best = { score, phase };
  }
  return (Math.abs(best.phase) / perSecond) * 1000;
}
