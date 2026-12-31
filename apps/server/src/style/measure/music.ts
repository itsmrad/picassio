import { breathe } from "./breathe.ts";
import { clamp, mean, median, quantile } from "./numbers.ts";
import { findBeats, heardFrom, onsetCurve, RATE, transform } from "./sound.ts";

/** What a piece of music is like from moment to moment, so that a part of it can be chosen for a scene. */

export interface Key {
  /** 0 is C, 11 is B. */
  tonic: number;
  isMinor: boolean;
}
export interface Piece {
  beats: number[];
  /** The first beat of every four. */
  bars: number[];
  /** Null without a clear beat. */
  bpm: number | null;
  /** Null when it is not clear. */
  key: Key | null;
  /** Where something is heard first, and where it ends. */
  fromMs: number;
  endMs: number;
  /** How much is playing, each `STEP_MS`, from 0 to 10. */
  fullness: number[];
}

export const STEP_MS = 100;
const WINDOW = 4096;
/** Bands of a third of an octave, from the lowest drum to the brightest cymbal. */
const [LOWEST_HZ, BANDS] = [40, 24];
/** A band counts as full so many dB under the loudest moments of the piece, and as empty here. */
const [FULL_DB, EMPTY_DB] = [-18, -58];
const OPEN_KEY = 0.05;

export async function readPiece(samples: Float32Array): Promise<Piece> {
  const { bands, chroma } = await spectrum(samples);
  // The same music must read the same in a quiet file and in a loud one.
  const loudest = quantile(
    bands.map((step) => Math.max(...step)),
    0.95,
  );
  const fullness = bands.map(
    (step) => 10 * mean(step.map((db) => clamp((db - loudest - EMPTY_DB) / (FULL_DB - EMPTY_DB)))),
  );
  const beats = await findBeats(samples);
  const gaps = beats.slice(1).map((ms, i) => ms - beats[i]!);
  return {
    ...{ beats, bars: await barsOf(samples, beats), fullness, key: keyOf(chroma) },
    bpm: gaps.length ? 60_000 / mean(gaps) : null,
    ...{ fromMs: heardFrom(samples), endMs: (samples.length / RATE) * 1000 },
  };
}

/** How much is playing between two moments, from 0 to 10. */
export const fullnessOf = ({ fullness }: Piece, fromMs: number, toMs: number) =>
  mean(fullness.slice(Math.floor(fromMs / STEP_MS), Math.ceil(toMs / STEP_MS)));

async function spectrum(samples: Float32Array) {
  const bands: number[][] = [];
  const chroma = new Array<number>(12).fill(0);
  const [re, im] = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
  const hz = RATE / WINDOW;
  const bandOf = Array.from({ length: WINDOW / 2 }, (_, b) =>
    Math.floor(3 * Math.log2((b * hz) / LOWEST_HZ)),
  );
  for (let at = 0; at + WINDOW <= samples.length; at += (RATE * STEP_MS) / 1000) {
    await breathe();
    for (let i = 0; i < WINDOW; i++) {
      re[i] = samples[at + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
      im[i] = 0;
    }
    transform(re, im);
    const power = new Array<number>(BANDS).fill(1e-9);
    const notes = new Array<number>(12).fill(0);
    for (let b = 1; b < WINDOW / 2; b++) {
      const size = re[b]! ** 2 + im[b]! ** 2;
      const band = bandOf[b]!;
      if (band >= 0 && band < BANDS) power[band]! += size;
      // Below, two notes share one step of the spectrum. Above, there are mostly overtones.
      if (b * hz > 110 && b * hz < 2000) {
        const note = Math.round(12 * Math.log2((b * hz) / 440)) + 9;
        notes[((note % 12) + 12) % 12]! += Math.sqrt(size);
      }
    }
    bands.push(power.map((p) => 10 * Math.log10(p)));
    // Each moment counts the same, so that one loud chord does not decide the key.
    const total = notes.reduce((a, b) => a + b, 0) || 1;
    for (const [i, n] of notes.entries()) chroma[i]! += n / total;
  }
  return { bands, chroma };
}

/** Of four beats, the one on which most sounds start is taken for the first. */
async function barsOf(samples: Float32Array, beats: number[]): Promise<number[]> {
  if (beats.length < 8) return beats;
  const onsets = await onsetCurve(samples);
  const perMs = onsets.length / ((samples.length / RATE) * 1000);
  const strength = beats.map((ms) => {
    const at = Math.round(ms * perMs);
    return Math.max(0, ...onsets.slice(Math.max(0, at - 2), at + 3));
  });
  const every4 = <T>(list: T[], first: number) => list.filter((_, i) => i % 4 === first);
  const first = [0, 1, 2, 3].reduce((a, b) =>
    median(every4(strength, b)) > median(every4(strength, a)) ? b : a,
  );
  return every4(beats, first);
}

/** How often each note is heard in music of a key, from its first note on (Krumhansl and Kessler). */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function keyOf(chroma: number[]): Key | null {
  const fits = [MAJOR, MINOR].flatMap((profile, isMinor) =>
    chroma.map((_, tonic) => ({
      ...{ tonic, isMinor: isMinor === 1 },
      fit: alike(profile, [...chroma.slice(tonic), ...chroma.slice(0, tonic)]),
    })),
  );
  const [best, ...rest] = fits.sort((a, b) => b.fit - a.fit);
  if (!best || !(best.fit > 0.5)) return null;
  // Keys that go together may both fit. Only another one makes it unclear.
  const other = rest.find((key) => !goTogether(key, best));
  if (other && best.fit - other.fit < OPEN_KEY) return null;
  return { tonic: best.tonic, isMinor: best.isMinor };
}

function alike(a: number[], b: number[]): number {
  const [ma, mb] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  for (const [i, value] of a.entries()) {
    ab += (value - ma) * (b[i]! - mb);
    aa += (value - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Whether two keys share all notes but one, or all: they may sound together for a moment. */
export function goTogether(a: Key | null, b: Key | null): boolean {
  if (!a || !b) return false;
  // A minor key has the notes of the major key three steps above. Fifths are neighbours.
  const fifths = ({ tonic, isMinor }: Key) => ((tonic + (isMinor ? 3 : 0)) * 7) % 12;
  const apart = Math.abs(fifths(a) - fifths(b));
  return Math.min(apart, 12 - apart) <= 1;
}

/** Whether two tempos meet on every beat, or on every second one. */
export const sameTempo = (a: number | null, b: number | null) =>
  !!a && !!b && [0.5, 1, 2].some((times) => Math.abs((a * times) / b - 1) < 0.04);

const NOTES = [
  "C",
  "D flat",
  "D",
  "E flat",
  "E",
  "F",
  "F sharp",
  "G",
  "A flat",
  "A",
  "B flat",
  "B",
];
export const keyName = ({ tonic, isMinor }: Key) =>
  `${NOTES[tonic]} ${isMinor ? "minor" : "major"}`;
