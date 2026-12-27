import {
  type AnimatableProp,
  applyOps,
  type CaptionWord,
  type Clip,
  type ClipOf,
  clipEnd,
  type Keyframe,
  Op,
  type OpInput,
  type ProjectDoc,
  type SourcedClip,
  type Transform,
} from "@picassio/core";

/** What the inspector's controls do to a project. Kept apart from the controls so it can be tested. */

export type AnimatedClip = Extract<Clip, { transform: Transform }>;
export const isAnimated = (clip: Clip): clip is AnimatedClip => "transform" in clip;

/** Position inside the clip's own animation, kept within the clip. */
export const animationTime = (clip: AnimatedClip, timeMs: number) =>
  Math.round(clip.offsetMs + Math.min(Math.max(0, timeMs - clip.startMs), clip.durationMs));

/** Close enough to the playhead to count as being on it. */
const NEAR_MS = 20;
export const keyframeAt = (keys: Keyframe[] | undefined, atMs: number) =>
  keys?.find((k) => Math.abs(k.atMs - atMs) <= NEAR_MS);

const withKeyframe = (keys: Keyframe[], atMs: number, value: number): Keyframe[] => {
  const near = keyframeAt(keys, atMs);
  const rest = keys.filter((k) => k !== near);
  const key: Keyframe = near ? { ...near, value } : { atMs, value, ease: "inOut" };
  return [...rest, key].sort((a, b) => a.atMs - b.atMs);
};

/** Changes values. A value that moves over time changes at the playhead only. */
export function setValues(
  clip: AnimatedClip,
  values: Partial<Record<AnimatableProp, number>>,
  timeMs: number,
) {
  const atMs = animationTime(clip, timeMs);
  const transform: Record<string, unknown> = {};
  const keyframes: Record<string, Keyframe[]> = {};
  for (const [name, value] of Object.entries(values)) {
    const keys = clip.transform.keyframes[name as AnimatableProp];
    if (keys?.length) keyframes[name] = withKeyframe(keys, atMs, value);
    else transform[name] = value;
  }
  return { transform: { ...transform, ...(Object.keys(keyframes).length && { keyframes }) } };
}

/** Adds a keyframe at the playhead, or removes the one that is there. */
export function toggleKeyframe(
  clip: AnimatedClip,
  props: AnimatableProp[],
  current: Record<string, number>,
  timeMs: number,
) {
  const atMs = animationTime(clip, timeMs);
  const all = clip.transform.keyframes;
  const remove = props.some((p) => keyframeAt(all[p], atMs));
  const keyframes: Record<string, Keyframe[]> = {};
  const still: Record<string, number> = {};
  for (const prop of props) {
    const keys = all[prop] ?? [];
    keyframes[prop] = remove
      ? keys.filter((k) => k !== keyframeAt(keys, atMs))
      : withKeyframe(keys, atMs, current[prop]!);
    // Without keyframes the clip rests where it is now.
    if (!keyframes[prop].length) still[prop] = current[prop]!;
  }
  return { transform: { ...still, keyframes } };
}

export const clearKeyframes = (props: AnimatableProp[], current: Record<string, number>) => ({
  transform: {
    ...Object.fromEntries(props.map((p) => [p, current[p]])),
    keyframes: Object.fromEntries(props.map((p) => [p, []])),
  },
});

const fits = (doc: ProjectDoc, ops: OpInput[]) => {
  try {
    applyOps(
      doc,
      ops.map((op) => Op.parse(op)),
    );
    return true;
  } catch {
    return false;
  }
};

/**
 * Plays the same part of the source faster or slower, so the clip gets shorter or longer. On the
 * main track the clips after it follow. Elsewhere they only move when they would be in the way.
 */
export function speedOps(doc: ProjectDoc, clips: SourcedClip[], speed: number): OpInput[] {
  const ops: OpInput[] = [];
  let now = doc;
  for (const { id } of [...clips].sort((a, b) => a.startMs - b.startMs)) {
    const track = now.tracks.find((t) => t.clips.some((c) => c.id === id))!;
    const clip = track.clips.find((c) => c.id === id) as SourcedClip;
    const durationMs = Math.max(1, Math.round((clip.durationMs * clip.speed) / speed));
    const change = durationMs - clip.durationMs;
    const update: OpInput = { type: "clip.update", clipId: id, patch: { speed, durationMs } };
    const after = track.clips.filter((c) => c.startMs >= clipEnd(clip));
    const follow: OpInput[] = after.length
      ? [
          {
            type: "clip.move",
            moves: after.map((c) => ({
              clipId: c.id,
              trackId: track.id,
              startMs: c.startMs + change,
            })),
          },
        ]
      : [];
    const step =
      track.role !== "main" && fits(now, [update])
        ? [update]
        : change > 0
          ? [...follow, update]
          : [update, ...follow];
    ops.push(...step);
    if (!fits(now, step)) return ops;
    now = applyOps(
      now,
      step.map((op) => Op.parse(op)),
    );
  }
  return ops;
}

/**
 * New words for a caption. Words that did not change keep their times; new ones share the time of
 * the words they replace, longer words getting more of it.
 */
export function rewordCue(clip: ClipOf<"caption">, text: string): CaptionWord[] {
  const old = clip.words;
  const next = text.trim().split(/\s+/).slice(0, 60);
  let head = 0;
  while (head < old.length && head < next.length && old[head]!.text === next[head]) head++;
  let tail = 0;
  while (
    tail < Math.min(old.length, next.length) - head &&
    old[old.length - 1 - tail]!.text === next[next.length - 1 - tail]
  )
    tail++;
  const replaced = old.slice(head, old.length - tail);
  const fresh = next.slice(head, next.length - tail);
  const before = old.slice(0, head);
  const after = old.slice(old.length - tail);
  if (fresh.length === replaced.length)
    return [...before, ...replaced.map((w, i) => ({ ...w, text: fresh[i]! })), ...after];

  // Words added between two others take the time of the word before them, or of the one after.
  if (!replaced.length && fresh.length) {
    const neighbour = before.pop() ?? after.shift();
    if (neighbour) {
      replaced.push(neighbour);
      if (neighbour === old[head - 1]) fresh.unshift(neighbour.text);
      else fresh.push(neighbour.text);
    }
  }
  const startMs = replaced[0]?.startMs ?? 0;
  const span = (replaced.at(-1)?.endMs ?? clip.durationMs) - startMs;
  const letters = fresh.reduce((sum, word) => sum + word.length, 0);
  let passed = 0;
  const spread = fresh.map((word) => {
    const from = startMs + Math.round((span * passed) / letters);
    passed += word.length;
    return { text: word, startMs: from, endMs: startMs + Math.round((span * passed) / letters) };
  });
  return [...before, ...spread, ...after];
}
