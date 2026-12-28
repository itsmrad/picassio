import { type Clip, clipEnd, frameMs, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { shownClips } from "./faults.ts";

/** Which pictures of a film to look at: how it opens, each shot, each text, and how it ends. */

export interface Moment {
  atMs: number;
  /** Why it matters, in a word or two. */
  why: string;
}

/** When a viewer decides whether to stay. */
export const OPENING_MS = [0, 1000, 2500];
export const isOpening = (atMs: number) => atMs <= OPENING_MS.at(-1)!;
/** More of them cost more to look at than they tell. */
const MOST = 16;
/** Closer than this, two pictures show the same. */
const NEAR_MS = 350;
/** A shot this long is looked at more than once. */
const GAP_MS = 6000;
/** Above the pictures that are only there because a long shot goes on. */
const RANK = { first: 0, end: 1, text: 2, shot: 3, on: 4 };

export function momentsOf(doc: ProjectDoc): Moment[] {
  const length = projectDurationMs(doc);
  if (!length) return [];
  const last = Math.max(0, Math.round(length - 2 * frameMs(doc.canvas)));
  const all: (Moment & { rank: number })[] = [
    ...OPENING_MS.map((ms) => ({
      atMs: Math.min(ms, last),
      why: ms ? "the opening" : "first picture",
      rank: RANK.first,
    })),
    { atMs: last, why: "last picture", rank: RANK.end },
    ...shownClips(doc)
      .filter((clip) => clip.startMs < length)
      .map((clip) => ({ atMs: settled(clip), ...reasonFor(clip) })),
  ];
  const kept: typeof all = [];
  const add = (one: (typeof all)[number]) => {
    if (kept.length < MOST && !kept.some((k) => Math.abs(k.atMs - one.atMs) < NEAR_MS))
      kept.push(one);
  };
  for (const rank of Object.values(RANK)) spread(all.filter((m) => m.rank === rank)).forEach(add);
  const times = () => kept.map((m) => m.atMs).sort((a, b) => a - b);
  for (let gap = widest(times()); gap[1] - gap[0] > GAP_MS && kept.length < MOST; ) {
    add({ atMs: Math.round((gap[0] + gap[1]) / 2), why: "it goes on", rank: RANK.on });
    gap = widest(times());
  }
  return kept.sort((a, b) => a.atMs - b.atMs).map(({ atMs, why }) => ({ atMs, why }));
}

const reasonFor = (clip: Clip) =>
  clip.type === "text" || clip.type === "graphic"
    ? { why: clip.type, rank: RANK.text }
    : { why: "shot", rank: RANK.shot };

/** When all of it is there: what appears step by step is complete late, other pictures by the middle. */
const settled = (clip: Clip) =>
  Math.round(clip.startMs + clip.durationMs * (clip.type === "graphic" ? 0.75 : 0.5));

/** The ones farthest apart first, so that a limit leaves out neighbours and not the second half. */
function spread<T extends Moment>(moments: T[]): T[] {
  const left = [...moments].sort((a, b) => a.atMs - b.atMs);
  const ordered: T[] = [];
  for (let step = left.length; step >= 1; step = step === 1 ? 0 : Math.ceil(step / 2))
    for (let i = 0; i < left.length; i += step)
      if (!ordered.includes(left[i]!)) ordered.push(left[i]!);
  return ordered;
}

const widest = (times: number[]): [number, number] =>
  times
    .slice(1)
    .map((to, i): [number, number] => [times[i]!, to])
    .reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0]);

export const isOver = (clip: Clip, atMs: number) => clip.startMs <= atMs && clipEnd(clip) > atMs;
