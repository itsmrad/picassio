import {
  clipEnd,
  findCleanUp,
  isSourced,
  mergeRanges,
  PEAKS_PER_SECOND,
  type ProjectDoc,
  type Range,
  SENTENCE_END,
  type SourcedClip,
  type SpokenWord,
} from "@picassio/core";

/** Finds where to cut a recording of somebody who talks, from the words and from how loud it is. Pure. */

/** Loudness of each file: `PEAKS_PER_SECOND` bytes for each second. */
export type Loudness = Map<string, Uint8Array>;

/** What plays without a cut in it. */
export interface Take {
  startMs: number;
  endMs: number;
}

const BUCKET_MS = 1000 / PEAKS_PER_SECOND;
/** A longer gap between two words is dead air. */
const PAUSE_MS = 350;
/** What stays of a pause: before the first word, after a word, and after a sentence. */
const LEAD_MS = 70;
const TAIL_MS = 90;
const SENTENCE_TAIL_MS = 160;
/** The last word rings out, and the film does not end on it like a slammed door. */
const LAST_TAIL_MS = 400;
/** Words are timed to about a tenth of a second, and their ends are the least certain. */
const LOOK_BACK_MS = 250;
const LOOK_ON_MS = 450;
/** A "t" or a "p" is silent for a moment in the middle of a word. */
const SILENT_LETTER_MS = 90;
/** Quiet is a tenth of this recording's own loud speech, so that a far microphone cuts like a near one. */
const QUIET = 0.1;
/** Removing less than this only makes the picture jump. */
const LEAST_GAIN_MS = 120;

/**
 * The takes that say these parts of the timeline, in the order of the parts. Long pauses, "um", and
 * the first tries at a sentence that is said again are left out. No word is cut.
 */
export function findTakes(
  doc: ProjectDoc,
  words: SpokenWord[],
  parts: Range[],
  loudness: Loudness,
): Take[] {
  const place = new Map(words.map((word, i) => [word, i]));
  const taken = new Set<SpokenWord>();
  const wanted = parts.map(([from, to]) =>
    words.filter((word) => {
      const inside = middle(word) >= from && middle(word) < to && !taken.has(word);
      if (inside) taken.add(word);
      return inside;
    }),
  );
  for (const { startMs, endMs } of findCleanUp(doc, words, { fillers: true, repeats: true })) {
    const gone = words.filter((word) => middle(word) > startMs && middle(word) < endMs);
    const after = words[(place.get(gone.at(-1)!) ?? -1) + 1];
    // A first try only goes when what replaces it is there.
    if (after && taken.has(after)) for (const word of gone) taken.delete(word);
  }

  const clips = new Map(
    doc.tracks.flatMap((track) => track.clips.filter(isSourced).map((clip) => [clip.id, clip])),
  );
  const groups: SpokenWord[][] = [];
  for (const part of wanted) {
    let last: SpokenWord | undefined;
    for (const word of part) {
      if (!taken.has(word)) continue;
      const goesOn =
        last &&
        place.get(word) === place.get(last)! + 1 &&
        word.clipId === last.clipId &&
        word.startMs - last.endMs <= PAUSE_MS;
      if (goesOn) groups.at(-1)!.push(word);
      else groups.push([word]);
      last = word;
    }
  }
  const hearing = new Map(
    [...Map.groupBy(words, (word) => word.clipId)].map(([clipId, own]) => [
      clipId,
      listenTo(clips.get(clipId)!, own, loudness),
    ]),
  );
  const takes = groups.map((group, i): Take => {
    const [first, last] = [group[0]!, group.at(-1)!];
    const [before, after] = [words[place.get(first)! - 1], words[place.get(last)! + 1]];
    const heard = hearing.get(first.clipId)!;
    const tail =
      i === groups.length - 1
        ? LAST_TAIL_MS
        : SENTENCE_END.test(last.text)
          ? SENTENCE_TAIL_MS
          : TAIL_MS;
    return {
      startMs: startOf(first, before, heard),
      endMs: endOf(last, after, heard, tail),
    };
  });
  return joined(takes);
}

const middle = ({ startMs, endMs }: SpokenWord) => (startMs + endMs) / 2;

interface Heard {
  clip: SourcedClip;
  /** From 0 to 1, where 1 is this person's loud speech. Without a waveform it is not known. */
  at?: (ms: number) => number;
}

function listenTo(clip: SourcedClip, words: SpokenWord[], loudness: Loudness): Heard {
  const peaks = loudness.get(clip.assetId);
  if (!peaks?.length) return { clip };
  const bucket = (ms: number) =>
    Math.floor((clip.inMs + (ms - clip.startMs) * clip.speed) / BUCKET_MS);
  const said = words
    .flatMap((word) => [...peaks.slice(bucket(word.startMs), bucket(word.endMs))])
    .sort((a, b) => a - b);
  const loud = said[Math.floor(said.length * 0.8)] || 1;
  return { clip, at: (ms) => (peaks[bucket(ms)] ?? 0) / loud };
}

/** Goes back from a word to where the voice begins, and leaves a breath before it. */
function startOf(word: SpokenWord, before: SpokenWord | undefined, { clip, at }: Heard): number {
  const neighbour = before?.clipId === word.clipId ? before : undefined;
  const least = Math.max(clip.startMs, neighbour ? middle(neighbour) : clip.startMs);
  const from = Math.max(least, word.startMs - LOOK_BACK_MS);
  if (!at) return Math.round(Math.max(least, neighbour?.endMs ?? least, word.startMs - LEAD_MS));
  const quiet = quietRuns(at, from, middle(word), BUCKET_MS * 4).at(-1);
  if (quiet) return Math.round(Math.max(quiet[0], quiet[1] - LEAD_MS));
  return quietest(at, from, Math.min(middle(word), word.startMs + 60));
}

/** Goes on from a word until the voice has faded, and leaves a little of the quiet after it. */
function endOf(
  word: SpokenWord,
  after: SpokenWord | undefined,
  { clip, at }: Heard,
  tail: number,
): number {
  const neighbour = after?.clipId === word.clipId ? after : undefined;
  const most = Math.min(clipEnd(clip), neighbour ? middle(neighbour) : clipEnd(clip));
  if (!at) return Math.round(Math.min(most, neighbour?.startMs ?? most, word.endMs + tail));
  const to = Math.min(most, word.endMs + LOOK_ON_MS + tail);
  const quiet = quietRuns(at, middle(word), to, SILENT_LETTER_MS).find(
    ([, end]) => end > word.endMs - LOOK_BACK_MS / 2,
  );
  if (quiet) return Math.round(Math.min(quiet[1], quiet[0] + tail));
  return quietest(at, Math.max(middle(word), word.endMs - 60), Math.min(most, word.endMs + 200));
}

/** The stretches of quiet of at least `longMs`, in order. */
function quietRuns(at: (ms: number) => number, from: number, to: number, longMs: number): Range[] {
  const runs: Range[] = [];
  let since: number | undefined;
  for (let ms = from; ms <= to + BUCKET_MS; ms += BUCKET_MS) {
    const isQuiet = ms <= to && at(ms) <= QUIET;
    if (isQuiet) since ??= ms;
    else if (since !== undefined) {
      if (ms - since >= longMs) runs.push([since, Math.min(ms, to)]);
      since = undefined;
    }
  }
  return runs;
}

/** Between two words that run into each other. */
function quietest(at: (ms: number) => number, from: number, to: number): number {
  let [best, lowest] = [from, Number.POSITIVE_INFINITY];
  for (let ms = from; ms <= to; ms += BUCKET_MS) {
    const loud = Math.max(at(ms - BUCKET_MS), at(ms), at(ms + BUCKET_MS));
    if (loud < lowest) [best, lowest] = [ms, loud];
  }
  return Math.round(best);
}

/** One take where a cut would win next to nothing, and no moment that is played twice. */
function joined(takes: Take[]): Take[] {
  const result: Take[] = [];
  for (const take of takes) {
    const last = result.at(-1);
    const gap = last && take.startMs - last.endMs;
    if (last && gap !== undefined && gap < LEAST_GAIN_MS && take.endMs > last.endMs && gap > -1000)
      last.endMs = take.endMs;
    else result.push({ ...take });
  }
  // Takes that are neighbours in the recording can both have wanted the breath between them.
  const inOrder = [...result].sort((a, b) => a.startMs - b.startMs);
  for (const [i, take] of inOrder.entries()) {
    const next = inOrder[i + 1];
    if (next && next.startMs < take.endMs) next.startMs = take.endMs;
  }
  return result.filter((take) => take.endMs - take.startMs >= 100);
}

/** What has to go so that only the takes are left. */
export function between(takes: Take[], durationMs: number): Range[] {
  const kept = mergeRanges(takes.map(({ startMs, endMs }): Range => [startMs, endMs]));
  const edges = [0, ...kept.flat(), durationMs];
  const gaps: Range[] = [];
  for (let i = 0; i < edges.length; i += 2) gaps.push([edges[i]!, edges[i + 1]!]);
  return gaps.filter(([from, to]) => to > from);
}

/** Where each take lies once only the takes are left, in the order they are heard. */
export function afterCut(takes: Take[]): Range[] {
  const inOrder = [...takes].sort((a, b) => a.startMs - b.startMs);
  let cursor = 0;
  const places = new Map(
    inOrder.map((take) => {
      const from = cursor;
      cursor += take.endMs - take.startMs;
      return [take, [from, cursor] as Range];
    }),
  );
  return takes.map((take) => places.get(take)!);
}
