/** Items closer together than this flash past. */
export const MIN_GAP_MS = 400;

export interface SpokenWord {
  text: string;
  startMs: number;
  endMs: number;
}

export const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/**
 * Finds when each cue is spoken. Cues are matched in order, so a repeated word finds the right place.
 * A cue that is missing is spread evenly between its neighbours and listed in `missed`.
 */
export function beatsFromCues(
  cues: (string | undefined)[],
  spoken: SpokenWord[],
  durationMs: number,
): { beats: number[]; missed: number[] } {
  const words = spoken.map((word) => plain(word.text));
  let from = 0;
  const found = cues.map((cue) => {
    const wanted = (cue ?? "").split(/\s+/).map(plain).filter(Boolean);
    if (!wanted.length) return null;
    for (let i = from; i + wanted.length <= words.length; i++)
      if (wanted.every((word, k) => words[i + k] === word)) {
        from = i + wanted.length;
        return spoken[i]!.startMs;
      }
    return null;
  });
  const missed = found.flatMap((time, i) => (time === null && cues[i] ? [i] : []));
  const end = Math.max(400, durationMs - 1200);
  const beats: number[] = [];
  for (let i = 0; i < found.length; i++) {
    let time = found[i] ?? null;
    if (time === null) {
      let next = i;
      while (next < found.length && found[next] === null) next++;
      const before = beats[i - 1];
      const after = found[next] ?? end;
      const left = next - i + (next < found.length ? 1 : 0);
      time =
        before === undefined ? Math.min(400, after) : before + (after - before) / Math.max(1, left);
    }
    beats.push(Math.round(Math.max(time, (beats[i - 1] ?? -MIN_GAP_MS) + MIN_GAP_MS)));
  }
  return { beats, missed };
}

/** How far ahead a word of the screen is looked for in what is said. */
const LOOK_AHEAD = 6;

/**
 * When each word on screen is said, between `fromMs` and `toMs`. Words that nobody says come between
 * their neighbours. null when the voice says something else.
 */
export function timesOf(
  words: string[],
  spoken: { startMs: number; text?: string }[],
  fromMs: number,
  toMs: number,
): number[] | null {
  const said = spoken.filter((w) => w.startMs >= fromMs - 400 && w.startMs < toMs);
  let next = 0;
  const found = words.map((word) => {
    const wanted = plain(word);
    if (!wanted) return null;
    const ahead = said.slice(next, next + LOOK_AHEAD);
    const at = ahead.findIndex((w) => plain(w.text ?? "") === wanted);
    if (at < 0) return null;
    next += at + 1;
    return said[next - 1]!.startMs;
  });
  if (found.filter((time) => time !== null).length < words.length / 2) return null;
  const times: number[] = [];
  found.forEach((time, i) => {
    if (time !== null) {
      times.push(time);
      return;
    }
    const after = found.findIndex((t, k) => k > i && t !== null);
    const before = times[i - 1] ?? fromMs;
    const end = after < 0 ? before + 220 : found[after]!;
    times.push(before + (end - before) / (after < 0 ? 1 : after - i + 1));
  });
  return times;
}
