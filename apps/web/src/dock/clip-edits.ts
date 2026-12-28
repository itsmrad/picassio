import {
  type AnimatableProp,
  applyOps,
  type CaptionWord,
  type Clip,
  type ClipOf,
  captionCues,
  clipEnd,
  findClip,
  frameMs,
  isFree,
  isSourced,
  type Keyframe,
  maxDurationMs,
  Op,
  OpError,
  type OpInput,
  type ProjectDoc,
  type SourcedClip,
  type SpokenWord,
  snapToFrame,
  type Track,
  type Transform,
} from "@picassio/core";
import { animated } from "@picassio/render/animate";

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

/** Adds a keyframe at the playhead, or removes the one that is there. The picture stays as it is. */
export function toggleKeyframe(clip: AnimatedClip, props: AnimatableProp[], timeMs: number) {
  const atMs = animationTime(clip, timeMs);
  const all = clip.transform.keyframes;
  const remove = props.some((p) => keyframeAt(all[p], atMs));
  const keyframes: Record<string, Keyframe[]> = {};
  const still: Record<string, number> = {};
  for (const prop of props) {
    const keys = all[prop] ?? [];
    const now = animated(clip.transform, prop, atMs);
    keyframes[prop] = remove
      ? keys.filter((k) => k !== keyframeAt(keys, atMs))
      : withKeyframe(keys, atMs, now);
    // Without keyframes the clip rests where it is now.
    if (!keyframes[prop].length) still[prop] = now;
  }
  return { transform: { ...still, keyframes } };
}

/** Removes all keyframes. The clip rests where it is at the playhead. */
export const clearKeyframes = (clip: AnimatedClip, props: AnimatableProp[], timeMs: number) => ({
  transform: {
    ...Object.fromEntries(
      props.map((p) => [p, animated(clip.transform, p, animationTime(clip, timeMs))]),
    ),
    keyframes: Object.fromEntries(props.map((p) => [p, []])),
  },
});

/**
 * How far an edit on this track moves what follows. Clips on other tracks belong to the main clips and
 * go with them, except when a separate voice leads: a shorter picture must never cut the voice.
 *
 * shortcut: a copy of the timeline's rule; use the timeline's when it is on main.
 */
export function reach(doc: ProjectDoc, track: Track): "track" | "all" {
  if (track.role !== "main") return "track";
  const ownSound = new Set(track.clips.map((c) => (isSourced(c) ? c.assetId : "")));
  const separateVoice = doc.tracks.some(
    (t) => t.role === "voice" && t.clips.some((c) => isSourced(c) && !ownSound.has(c.assetId)),
  );
  return separateVoice ? "track" : "all";
}

/** Changes the end of a clip. On the main track what follows it moves along. */
export function lengthOps(doc: ProjectDoc, clipId: string, durationMs: number): OpInput[] {
  const found = findClip(doc, clipId);
  if (!found) return [];
  const { clip, track } = found;
  const toMs = clip.startMs + durationMs;
  const ripple = track.role === "main" ? reach(doc, track) : "none";
  return [{ type: "clip.trim", clipId, edge: "end", toMs, ripple }];
}

/** Where a clip can start and how long it can be, given its file and its neighbours. */
export function timingLimits(doc: ProjectDoc, clipId: string) {
  const { clip, track } = findClip(doc, clipId)!;
  const index = track.clips.indexOf(clip);
  const before = track.clips[index - 1];
  const nextMs = track.clips[index + 1]?.startMs ?? DAY_MS;
  const file = maxDurationMs(clip, "assetId" in clip ? doc.assets[clip.assetId] : undefined);
  const room = track.role === "main" ? DAY_MS : nextMs;
  return {
    firstStartMs: before ? clipEnd(before) : 0,
    lastStartMs: nextMs - clip.durationMs,
    longestMs: Math.min(file, room - clip.startMs),
  };
}
const DAY_MS = 86_400_000;

/**
 * Plays the same part of the source faster or slower, so the clip gets shorter or longer and its
 * keyframes stay on the same pictures. On the main track what follows moves along, if gaps close
 * there. Elsewhere clips only move when they would be in the way. Captions stay on their words, and
 * titles and pictures over the main track move along, whole when there is room.
 */
export function speedOps(
  doc: ProjectDoc,
  clipIds: readonly string[],
  speed: number,
  closeGaps = true,
): OpInput[] {
  const chosen = new Set(clipIds);
  const changing = doc.tracks
    .flatMap((track) =>
      track.clips.filter(isSourced).flatMap((clip) => (chosen.has(clip.id) ? { clip, track } : [])),
    )
    .filter(({ clip }) => clip.speed !== speed)
    .sort((a, b) => a.clip.startMs - b.clip.startMs);
  const mainTrack = doc.tracks.find((t) => t.role === "main");
  const mainLeads = !!mainTrack && reach(doc, mainTrack) === "all";
  // Captions belong to what is spoken.
  const spoken = mainLeads ? "main" : "voice";
  const changingOn = (role: Track["role"]) =>
    changing.filter(({ track }) => track.role === role).map(({ clip }) => clip);
  const endsAfterFirst = (track: Track, changed: Clip[]) =>
    !track.locked && !!changed[0] && track.clips.some((c) => clipEnd(c) > changed[0]!.startMs);

  const captions = doc.tracks.filter(
    (t) => t.role === "captions" && endsAfterFirst(t, changingOn(spoken)),
  );
  const cues = new Map(captions.map((t) => [t.id, t.clips.filter((c) => c.type === "caption")]));
  const over = doc.tracks.filter(
    (t) =>
      closeGaps && mainLeads && isOverMain(t) && !t.locked && endsAfterFirst(t, changingOn("main")),
  );
  const moments: ((ms: number) => number)[] = [];

  const ops: OpInput[] = [];
  let now = doc;
  const apply = (step: OpInput[]) => {
    if (!step.length) return;
    ops.push(...step);
    now = applyOps(
      now,
      step.map((op) => Op.parse(op)),
    );
  };
  const change = ({ clip: { id } }: { clip: Clip }) => {
    const found = findClip(now, id);
    // An earlier clip on the main track may have cut this one away.
    if (!found || !isSourced(found.clip)) return;
    const { clip, track } = found;
    const stretch = clip.speed / speed;
    const durationMs = Math.max(
      wholeFrame(now),
      snapToFrame(clip.durationMs * stretch, now.canvas),
    );
    const room =
      durationMs <= clip.durationMs || isFree(track, clip.startMs, durationMs, new Set([id]));
    const packed = closeGaps && track.role === "main";
    const ripple = packed ? reach(now, track) : room ? "none" : "track";
    const update: OpInput = {
      type: "clip.update",
      clipId: id,
      patch: { speed, ...(isAnimated(clip) && stretched(clip, stretch)) },
    };
    const toMs = clip.startMs + durationMs;
    const resize: OpInput = { type: "clip.trim", clipId: id, edge: "end", toMs, ripple };
    // Slower first shows less of the source, faster first needs less time: either way it fits.
    apply(durationMs > clip.durationMs ? [update, resize] : [resize, update]);
    if (track.role === "main") moments.push(momentAfter(clip, durationMs));
    if (track.role !== spoken) return;
    for (const [trackId, clips] of cues)
      cues.set(trackId, captionsAfter(clips, clip, durationMs, ripple !== "none"));
  };
  const lock = (locked: boolean) =>
    [...captions, ...over].map(
      ({ id }): OpInput => ({ type: "track.update", trackId: id, patch: { locked } }),
    );

  /** One that gets longer does so after the titles moved, and needs its room then. */
  const lengthAfter = (c: Clip) =>
    chosen.has(c.id) && isSourced(c) && c.speed > speed
      ? Math.max(wholeFrame(doc), snapToFrame((c.durationMs * c.speed) / speed, doc.canvas))
      : c.durationMs;

  // Clips over the main track have the most room before it gets shorter, or after it got longer.
  const isAbove = (c: (typeof changing)[number]) => over.includes(c.track);
  const endsBefore = new Map(over.flatMap((t) => t.clips.map((c) => [c.id, clipEnd(c)])));
  try {
    for (const c of changing) if (isAbove(c) && c.clip.speed < speed) change(c);
    // Locked, because a resize would cut what is over the end of the clip.
    apply(lock(true));
    for (const c of changing) if (!isAbove(c)) change(c);
    apply(lock(false));
    apply([...cues].map(([trackId, clips]) => ({ type: "captions.set", trackId, clips })));
    for (const { id } of over)
      apply(movedAlong(now, id, moments, changingOn("main"), endsBefore, lengthAfter));
    for (const c of changing) if (isAbove(c) && c.clip.speed > speed) change(c);
  } catch (error) {
    // Not possible: saving it says why.
    if (!(error instanceof OpError)) throw error;
  }
  return ops;
}

const wholeFrame = (doc: ProjectDoc) => Math.ceil(frameMs(doc.canvas));

/** Titles and pictures that belong to the main clips below them. */
const isOverMain = ({ kind, role }: Track) =>
  kind === "visual" && role !== "main" && role !== "captions";

/**
 * Titles and pictures after main clips got a new speed. Each starts at the same picture as before,
 * and those that touched over a changed clip still touch. One is only shortened when it would run
 * into the next one, or further past the end of the video than before.
 */
function movedAlong(
  doc: ProjectDoc,
  trackId: string,
  moments: ((ms: number) => number)[],
  changed: Clip[],
  endsBefore: Map<string, number>,
  lengthAfter: (clip: Clip) => number,
): OpInput[] {
  const { clips } = doc.tracks.find((t) => t.id === trackId)!;
  const videoEnd = Math.max(...doc.tracks.find((t) => t.role === "main")!.clips.map(clipEnd));
  const moved = (ms: number) => moments.reduce((at, moment) => moment(at), ms);
  const shortest = (clip: Clip) => Math.min(wholeFrame(doc), clip.durationMs);
  const starts: number[] = [];
  for (const [i, clip] of clips.entries()) {
    let startMs = moved(clip.startMs);
    const before = clips[i - 1];
    if (before) {
      const from = starts[i - 1]!;
      const touched = clip.startMs - clipEnd(before) <= 1;
      const within = changed.some((c) => c.startMs < clip.startMs && clip.startMs < clipEnd(c));
      const longer = lengthAfter(before);
      if (touched && within)
        startMs = longer > before.durationMs ? from + longer : Math.min(startMs, from + longer);
      startMs = Math.max(startMs, from + shortest(before));
    }
    starts.push(startMs);
  }
  const shorter = clips.flatMap((clip, i): OpInput[] => {
    const nextMs = starts[i + 1] ?? Number.POSITIVE_INFINITY;
    const room = Math.min(nextMs, Math.max(videoEnd, moved(endsBefore.get(clip.id)!))) - starts[i]!;
    if (room >= clip.durationMs) return [];
    const toMs = clip.startMs + Math.max(shortest(clip), room);
    return [{ type: "clip.trim", clipId: clip.id, edge: "end", toMs }];
  });
  const moves = clips.flatMap(({ id, startMs }, i) =>
    starts[i] === startMs ? [] : { clipId: id, trackId, startMs: starts[i]! },
  );
  return moves.length ? [...shorter, { type: "clip.move", moves }] : shorter;
}

/** Where a moment on the timeline ends up once a clip lasts `durationMs`. */
const momentAfter = (clip: Clip, durationMs: number) => (ms: number) => {
  if (ms <= clip.startMs) return ms;
  if (ms >= clipEnd(clip)) return ms + durationMs - clip.durationMs;
  return Math.round(clip.startMs + ((ms - clip.startMs) * durationMs) / clip.durationMs);
};

/** Captions once a clip lasts `durationMs`: those over it keep to its words, later ones may follow. */
function captionsAfter(
  cues: ClipOf<"caption">[],
  clip: SourcedClip,
  durationMs: number,
  follow: boolean,
): ClipOf<"caption">[] {
  const end = clipEnd(clip);
  const moved = momentAfter(clip, durationMs);
  let free = 0;
  return cues.map((cue) => {
    if (clipEnd(cue) <= clip.startMs) return cue;
    const later = cue.startMs >= end;
    const startMs = Math.max(free, later && !follow ? cue.startMs : moved(cue.startMs));
    const lastsMs = later ? cue.durationMs : Math.max(1, moved(clipEnd(cue)) - startMs);
    free = startMs + lastsMs;
    if (later) return { ...cue, startMs };
    const inCue = (ms: number) => Math.max(0, moved(cue.startMs + ms) - startMs);
    const words = cue.words.map((w) => ({
      ...w,
      startMs: inCue(w.startMs),
      endMs: Math.max(inCue(w.startMs) + 1, inCue(w.endMs)),
    }));
    return { ...cue, startMs, durationMs: lastsMs, words };
  });
}

function stretched(clip: AnimatedClip, by: number) {
  const keyframes = Object.fromEntries(
    Object.entries(clip.transform.keyframes).map(([prop, keys]) => [
      prop,
      keys.map((k) => ({ ...k, atMs: Math.round(k.atMs * by) })),
    ]),
  );
  return { offsetMs: Math.round(clip.offsetMs * by), transform: { keyframes } };
}

/** What one track can hold. */
const MOST_CUES = 5000;
const MOST_AT_ONCE = 12;

/**
 * Captions that show this many words at once. In a long video that can be more captions than a track
 * holds: then each shows as few words more as will do, and `notice` says so. null: nothing fits.
 */
export function cuesThatFit(words: SpokenWord[], asked: number) {
  for (let wordsPerCue = asked; wordsPerCue <= MOST_AT_ONCE; wordsPerCue++) {
    const clips = captionCues(words, wordsPerCue);
    if (clips.length > MOST_CUES) continue;
    const notice =
      wordsPerCue > asked &&
      `This video is too long to show so few words at once. It shows ${wordsPerCue}.`;
    return { clips, wordsPerCue, notice };
  }
  return null;
}
export const TOO_MANY_CUES = "This video is too long for captions. Split it into shorter projects.";

export const MOST_WORDS = 60;
const MOST_LETTERS = 80;

/** What to say when these words do not fit in one caption. */
export function cueProblem(text: string): string | null {
  const words = text.trim().split(/\s+/);
  if (words.length > MOST_WORDS) {
    return `One caption can hold ${MOST_WORDS} words. This has ${words.length}, so shorten it.`;
  }
  const long = words.find((word) => word.length > MOST_LETTERS);
  return long
    ? `"${long.slice(0, 20)}..." is too long for one word. Add a space, or use at most ${MOST_LETTERS} letters.`
    : null;
}

/**
 * New words for a caption. Words that did not change keep their times; new ones share the time of
 * the words they replace, longer words getting more of it.
 */
export function rewordCue(clip: ClipOf<"caption">, text: string): CaptionWord[] {
  const old = clip.words;
  const next = text.trim().split(/\s+/);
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
