import type { TranscriptWord } from "@picassio/core";
import { type DirectedLine, wordsHeard } from "./directions.ts";
import { join, type Pcm } from "./pcm.ts";

/** So that a cut in a breath makes no click. */
const FADE_MS = 4;

/** The sound that is compared to find the quietest place. */
const WINDOW_MS = 20;
/** The times of words are this far off at most, where a word has a soft end. */
const NEAR_MS = 60;

/**
 * Makes the silence before each line at least as long as it asks for. No service takes a pause as a
 * number, so it is cut into the sound, where it is quietest between the two words.
 */
export function addPauses(sound: Pcm, words: TranscriptWord[], lines: DirectedLine[]) {
  const counts = lines.map((line) => wordsHeard(line.text).length);
  const unchanged = { sound, words };
  if (counts.reduce((a, b) => a + b, 0) !== words.length) return unchanged;
  const parts: Pcm[] = [];
  const timed: TranscriptWord[] = [];
  const { rate, samples } = sound;
  let [first, from, added] = [0, 0, 0];
  for (const [i, { pause = 0 }] of lines.entries()) {
    const before = words[first - 1]?.endMs ?? 0;
    const starts = words[first]!.startMs;
    const missing = Math.round(pause * 1000 - (starts - before));
    if (pause && missing > 0) {
      const at = quietest(sound, before, starts);
      parts.push(faded({ samples: samples.subarray(from, at), rate }));
      parts.push({ samples: new Int16Array(Math.round((missing / 1000) * rate)), rate });
      from = at;
      added += missing;
    }
    const mine = words.slice(first, first + counts[i]!);
    first += counts[i]!;
    timed.push(...mine.map((w) => ({ ...w, startMs: w.startMs + added, endMs: w.endMs + added })));
  }
  if (!added) return unchanged;
  parts.push(faded({ samples: samples.subarray(from), rate }));
  return { sound: join(parts.filter((part) => part.samples.length)), words: timed };
}

/** Where it is quietest between two moments, and the nearest such place to the middle of them. */
function quietest({ samples, rate }: Pcm, fromMs: number, toMs: number): number {
  const at = (ms: number) => Math.round((ms / 1000) * rate);
  const [middle, half, step] = [at((fromMs + toMs) / 2), at(WINDOW_MS / 2), at(5)];
  const reach = at((toMs - fromMs) / 2 + NEAR_MS);
  let [best, lowest] = [Math.min(samples.length, middle), Number.POSITIVE_INFINITY];
  for (let away = 0; away <= reach; away += step) {
    for (const place of away ? [middle - away, middle + away] : [middle]) {
      if (place < half || place + half > samples.length) continue;
      const level = samples.subarray(place - half, place + half).reduce((sum, v) => sum + v * v, 0);
      if (level < lowest) [best, lowest] = [place, level];
    }
  }
  return best;
}

/** Quiet at both ends. */
function faded({ samples, rate }: Pcm): Pcm {
  const fade = (FADE_MS / 1000) * rate;
  const edge = (i: number) => Math.min(1, i / fade, (samples.length - 1 - i) / fade);
  return { samples: Int16Array.from(samples, (v, i) => Math.round(v * edge(i))), rate };
}
