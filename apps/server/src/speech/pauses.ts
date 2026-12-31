import type { TranscriptWord } from "@picassio/core";
import { type DirectedLine, wordsHeard } from "./directions.ts";
import { join, type Pcm } from "./pcm.ts";

/** So that a cut in a breath makes no click. */
const FADE_MS = 4;

/**
 * Makes the silence before each line at least as long as it asks for. No service takes a pause as a
 * number, so it is cut into the sound, in the middle of the quiet that is there already.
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
      const at = Math.min(samples.length, Math.round(((before + starts) / 2000) * rate));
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

/** Quiet at both ends. */
function faded({ samples, rate }: Pcm): Pcm {
  const fade = (FADE_MS / 1000) * rate;
  const edge = (i: number) => Math.min(1, i / fade, (samples.length - 1 - i) / fade);
  return { samples: Int16Array.from(samples, (v, i) => Math.round(v * edge(i))), rate };
}
