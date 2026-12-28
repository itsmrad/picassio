import { assertOnRightTrack, assertWithinLimits, assetsOf, OpError } from "./ops.ts";
import { same } from "./same.ts";
import type { Clip, ProjectDoc, Track } from "./schema.ts";
import { clipEnd, isSourced, maxDurationMs } from "./timeline.ts";

/**
 * What a change did, as before and after values per object ("clip:x", "track:y"). Stored with every
 * revision. Browsers use effects to catch up, and undo uses them to reverse one change while
 * keeping later edits to other things. Replaying them never depends on how operations work today.
 */
export interface Effect {
  /** "canvas", "audio", "order", or a kind and id such as "clip:clip_ab12". */
  target: string;
  /** Changed fields. null when the object did not exist. */
  before: Fields | null;
  after: Fields | null;
}
type Fields = Record<string, unknown>;

/** What a clip shows, and when. These only make sense together. */
const TIMING = ["startMs", "durationMs", "inMs", "speed"];

function* objects(doc: ProjectDoc): Generator<[string, Fields]> {
  yield ["canvas", doc.canvas];
  yield ["audio", doc.audio];
  yield ["order", { tracks: doc.tracks.map((t) => t.id) }];
  for (const asset of Object.values(doc.assets)) yield [`asset:${asset.id}`, asset];
  for (const marker of doc.markers) yield [`marker:${marker.id}`, marker];
  for (const track of doc.tracks) {
    const { clips, ...fields } = track;
    yield [`track:${track.id}`, fields];
    for (const clip of clips) yield [`clip:${clip.id}`, { ...clip, trackId: track.id }];
  }
}

/** An edit keeps the clips it does not touch, so most tracks need no comparing clip by clip. */
function withoutSame(doc: ProjectDoc, other: ProjectDoc): ProjectDoc {
  const others = new Map(other.tracks.map((t) => [t.id, new Set(t.clips)]));
  return {
    ...doc,
    tracks: doc.tracks.map((track) => {
      const same = others.get(track.id);
      return same ? { ...track, clips: track.clips.filter((clip) => !same.has(clip)) } : track;
    }),
  };
}

export function diffDocs(from: ProjectDoc, to: ProjectDoc): Effect[] {
  const [before, after] = [withoutSame(from, to), withoutSame(to, from)];
  const old = new Map(objects(before));
  const effects: Effect[] = [];
  for (const [target, now] of objects(after)) {
    const was = old.get(target);
    old.delete(target);
    if (!was) {
      effects.push({ target, before: null, after: now });
      continue;
    }
    const from: Fields = {};
    const to: Fields = {};
    let changed = false;
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (same(was[key], now[key])) continue;
      from[key] = was[key];
      to[key] = now[key];
      changed = true;
    }
    if (changed) effects.push({ target, before: from, after: to });
  }
  for (const [target, was] of old) effects.push({ target, before: was, after: null });
  return effects;
}

/** Moves a document from the state before the effects to the state after them. */
export const applyEffects = (doc: ProjectDoc, effects: readonly Effect[]): ProjectDoc =>
  rebuild(doc, effects).doc;

/**
 * Reverses effects. A field somebody changed since keeps its newer value and is counted in `kept`.
 * Throws OpError when a clip was timed anew since, or what remains would not be a valid timeline.
 *
 * To reverse several changes, newest first, pass the same `held` each time. It remembers what was
 * kept, so that an older change does not take it back.
 */
export function revertEffects(
  doc: ProjectDoc,
  effects: readonly Effect[],
  held = new Set<string>(),
) {
  const reversed = effects.map(({ target, before, after }) => ({
    target,
    before: after,
    after: before,
  }));
  return rebuild(doc, reversed, held);
}

/** With `held`, newer values stay, and their names ("clip:x" or "clip:x.startMs") are added to it. */
function rebuild(doc: ProjectDoc, effects: readonly Effect[], held?: Set<string>) {
  const state = new Map(objects(doc));
  const heldBefore = held?.size ?? 0;
  for (const { target, before, after } of effects) {
    if (held?.has(target)) continue;
    const current = state.get(target);
    if (after === null) {
      const touched = [...(held ?? [])].some((name) => name.startsWith(`${target}.`));
      if (held && current && before && (touched || !matches(current, before))) held.add(target);
      else state.delete(target);
    } else if (before === null) {
      if (held && current) held.add(target);
      else state.set(target, after);
    } else if (!current) {
      held?.add(target);
    } else {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      // Half of the old timing and half of the new one would show another part of the file.
      const retimed = TIMING.some((key) => keys.has(key) && !same(current[key], before[key]));
      if (held && target.startsWith("clip:") && retimed) {
        throw new OpError("out_of_source", `Later edits to clip "${current.id}" are in the way.`);
      }
      const next = { ...current };
      // Both sides, because a field that was missing on one is lost when stored as JSON.
      for (const key of keys) {
        const name = `${target}.${key}`;
        if (held && (held.has(name) || !same(current[key], before[key]))) held.add(name);
        else if (after[key] === undefined) delete next[key];
        else next[key] = after[key];
      }
      state.set(target, next);
    }
  }
  const orders = effects.flatMap((e) =>
    e.target === "order" && e.after ? [e.after.tracks as string[]] : [],
  );
  orders.push(doc.tracks.map((track) => track.id));
  if (!held) return { doc: assemble(doc, state, orders), kept: 0 };
  const kept = held.size - heldBefore + keepWhatIsUsed(doc, state);
  const next = assemble(doc, state, orders);
  assertWithinLimits(doc, next);
  assertInSource(next, new Set(effects.map((e) => e.target)));
  return { doc: next, kept };
}

/** Puts back media and tracks that a clip somebody kept still needs. Returns how many. */
function keepWhatIsUsed(doc: ProjectDoc, state: Map<string, Fields>): number {
  let count = 0;
  const all = new Map(objects(doc));
  for (const [target, fields] of [...state]) {
    if (!target.startsWith("clip:")) continue;
    const media = assetsOf(fields as unknown as Clip).map((id) => `asset:${id}`);
    for (const needed of [`track:${fields.trackId}`, ...media]) {
      if (state.has(needed) || !all.has(needed)) continue;
      state.set(needed, all.get(needed)!);
      count++;
    }
  }
  return count;
}

/** A clip that took its start from before and its length from a later edit may need missing media. */
function assertInSource(doc: ProjectDoc, targets: Set<string>) {
  for (const clip of doc.tracks.flatMap((t) => t.clips)) {
    if (!isSourced(clip) || !targets.has(`clip:${clip.id}`)) continue;
    if (clip.durationMs > maxDurationMs(clip, doc.assets[clip.assetId]) + 100) {
      throw new OpError("out_of_source", `Later edits to clip "${clip.id}" are in the way.`);
    }
  }
}

/** The order of the tracks that are there. One it does not name goes where `orders` had it. */
function orderOf(wanted: string[], there: ReadonlyMap<string, Track>, orders: string[][]) {
  const ids = wanted.filter((id) => there.has(id));
  for (const order of orders) {
    order.forEach((id, i) => {
      if (!there.has(id) || ids.includes(id)) return;
      const below = order.slice(0, i).findLast((other) => ids.includes(other));
      ids.splice(below === undefined ? 0 : ids.indexOf(below) + 1, 0, id);
    });
  }
  return ids;
}

function assemble(doc: ProjectDoc, state: Map<string, Fields>, orders: string[][]): ProjectDoc {
  const tracks = new Map<string, Track>();
  const assets: ProjectDoc["assets"] = {};
  const markers: ProjectDoc["markers"] = [];
  const clips: Array<Clip & { trackId: string }> = [];
  for (const [target, fields] of state) {
    const kind = target.slice(0, target.indexOf(":"));
    if (kind === "track") tracks.set(fields.id as string, { ...(fields as Track), clips: [] });
    else if (kind === "asset") assets[fields.id as string] = fields as ProjectDoc["assets"][string];
    else if (kind === "marker") markers.push(fields as ProjectDoc["markers"][number]);
    else if (kind === "clip") clips.push(fields as Clip & { trackId: string });
  }
  for (const { trackId, ...clip } of clips) {
    const track = tracks.get(trackId);
    if (!track) throw new OpError("invalid", `Clip "${clip.id}" would lose its track.`);
    if ("assetId" in clip && !assets[clip.assetId]) {
      throw new OpError("invalid", `Clip "${clip.id}" would lose its media.`);
    }
    assertOnRightTrack(track, clip as Clip);
    track.clips.push(clip as Clip);
  }
  for (const track of tracks.values()) {
    track.clips.sort((a, b) => a.startMs - b.startMs);
    track.clips.forEach((clip, i) => {
      const next = track.clips[i + 1];
      if (next && clipEnd(clip) > next.startMs) {
        throw new OpError("overlap", `Later edits on "${track.name}" are in the way.`);
      }
    });
  }
  const order = orderOf(state.get("order")!.tracks as string[], tracks, orders);
  const ordered = order.flatMap((id) => {
    const track = tracks.get(id);
    tracks.delete(id);
    return track ? [track] : [];
  });
  return {
    ...doc,
    canvas: state.get("canvas") as ProjectDoc["canvas"],
    audio: state.get("audio") as ProjectDoc["audio"],
    tracks: [...ordered, ...tracks.values()],
    assets,
    markers: markers.sort((a, b) => a.atMs - b.atMs),
  };
}

const matches = (current: Fields, expected: Fields) =>
  Object.keys(expected).every((key) => same(current[key], expected[key]));
