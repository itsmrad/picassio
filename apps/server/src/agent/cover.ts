import type { Phrase, Range } from "@picassio/core";

/** Chooses where a talk shows something other than the face. Pure. */

/** The face comes first, because people stay for somebody who looks at them. */
const OPENING_MS = 3000;
const SHORTEST_MS = 2000;
const LONGEST_MS = 5000;
/** The face is seen for at least this long in between. */
const FACE_MS = 1300;
/** Of the whole film. More, and nobody is talking to you any more. */
const SHARE = 0.45;
/** Instead of a face with shut eyes, which is a bad first picture. */
const FIRST_PICTURE_MS = 2400;

/**
 * Stretches in which a picture or a graphic can cover the person, each inside one sentence. Never over
 * the last sentence or the times in `close`, which need the face, and over the opening only when the eyes
 * are shut there.
 */
export function placesToCover(
  lines: Phrase[],
  { close, endMs, startsShut }: { close: Range[]; endMs: number; startsShut: boolean },
): Range[] {
  const first = Math.min(FIRST_PICTURE_MS, endMs / 3);
  const places: Range[] = startsShut ? [[0, first]] : [];
  let left = endMs * SHARE - (startsShut ? first : 0);
  let free = startsShut ? first + FACE_MS : OPENING_MS;
  for (const line of lines.slice(0, -1)) {
    if (close.some(([from, to]) => line.startMs < to && line.endMs > from)) continue;
    for (;;) {
      const from = Math.max(line.startMs, free);
      const to = Math.min(line.endMs, from + LONGEST_MS, from + left);
      if (to - from < SHORTEST_MS) break;
      places.push([from, to]);
      left -= to - from;
      free = to + FACE_MS;
    }
  }
  return places;
}
