/** Finds where a new shot begins, from how much each frame differs from the one before it. */

/** Goes into an FFmpeg filter chain. The scores then appear in the log, for `readCuts`. */
export const CUT_SCORES = "scale=320:-2,scdet=t=2";

/** A change this strong is a cut whatever happens around it. */
const CLEAR = 12;
/** A weaker one has to stand out, or every step of a handheld camera would count. */
const FAINT = 3.5;
const STANDS_OUT = 1.7;
/** The first change FFmpeg sees has nothing to be compared with, so its score is too high. */
const SETTLED_MS = 100;
const NEAR_MS = 400;
const NEXT_FRAME_MS = 50;
/** Drawn animation and flashing lights change the whole picture many times a second. */
const MOST_PER_SECOND = 3;

/** Times in milliseconds, counted from where FFmpeg started reading. */
export function readCuts(log: string): number[] {
  const line = /lavfi\.scd\.score: ([\d.]+), lavfi\.scd\.time: ([\d.]+)/g;
  const changes = [...log.matchAll(line)].map((m) => ({
    score: Number(m[1]),
    atMs: Math.round(Number(m[2]) * 1000),
  }));
  const cuts = changes.filter(({ score, atMs }, i) => {
    if (score < FAINT || atMs < SETTLED_MS) return false;
    let strongest = 0;
    for (const step of [-1, 1]) {
      for (let j = i + step; changes[j]; j += step) {
        const away = Math.abs(changes[j]!.atMs - atMs);
        if (away > NEAR_MS) break;
        // A frame that mixes two shots makes one cut look like two in a row.
        if (away <= NEXT_FRAME_MS && score >= changes[j]!.score) continue;
        strongest = Math.max(strongest, changes[j]!.score);
      }
    }
    return score >= CLEAR || score >= strongest * STANDS_OUT;
  });
  const times = cuts.map((cut) => cut.atMs);
  return times.filter(
    (cut) => times.filter((other) => Math.abs(other - cut) <= 500).length <= MOST_PER_SECOND,
  );
}
