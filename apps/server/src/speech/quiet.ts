import type { TranscriptWord } from "@picassio/core";
import type { Pcm } from "./pcm.ts";

const STEP_MS = 10;
/** Shorter quiet is part of a word, such as the moment before a "t" or a "p". */
const PAUSE_MS = 200;
/**
 * Quieter than the loud parts by this much. Measured in December 2026 on 7 people reading 100 seconds
 * each: of 73 pauses of 0.6 s or more, 33 showed between the words before, and all of them with this.
 * shortcut: compared with the loud parts of the whole sound, so a much quieter second person can lose
 * up to 0.2 s of a word, and steady noise less than this below the speech hides every pause. Compare
 * with the seconds around each moment when either is reported.
 */
const QUIET_DB = 28;
/** A click or a lip sound does not end a pause. */
const CLICK_MS = 40;
/** The last sound of a word fades, so a little of the quiet stays with it. */
const FADE_MS = 40;

/**
 * Takes the silence out of words that a model stretched over it, so that pauses show. The words are
 * timed from the start of this sound.
 */
export function leaveOutQuiet(words: TranscriptWord[], sound: Pcm): TranscriptWord[] {
  const pauses = findQuiet(sound);
  return words.map((word) => {
    let { startMs, endMs } = word;
    for (const [from, to] of pauses) {
      if (to <= startMs || from >= endMs) continue;
      // The word is on the side where more of it is heard.
      if (from - startMs >= endMs - to) endMs = Math.min(endMs, from + FADE_MS);
      else startMs = Math.max(startMs, to - FADE_MS);
    }
    // All of it was quiet: the model knows better than we do.
    return endMs - startMs > FADE_MS ? { ...word, startMs, endMs } : word;
  });
}

function findQuiet({ samples, rate }: Pcm): [fromMs: number, toMs: number][] {
  const step = (rate * STEP_MS) / 1000;
  const levels: number[] = [];
  for (let at = 0; at + step <= samples.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i++) sum += samples[i]! ** 2;
    levels.push(10 * Math.log10(sum / step + 1));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0;
  const isLoud = levels.map((level) => level >= loud - QUIET_DB);
  const quiet: [number, number][] = [];
  for (let i = 0; i < levels.length; i++) {
    if (isLoud[i]) continue;
    const from = i;
    let to = i;
    // Goes on over a click.
    while (i < levels.length && i - to <= CLICK_MS / STEP_MS) if (!isLoud[i++]) to = i;
    i = to;
    if ((to - from) * STEP_MS >= PAUSE_MS) quiet.push([from * STEP_MS, to * STEP_MS]);
  }
  return quiet;
}
