import {
  type AssetRef,
  applyOps,
  type Clip,
  type ClipInput,
  clipEnd,
  cutThrough,
  findClip,
  frameMs,
  isFree,
  isSourced,
  leftBehind,
  maxDurationMs,
  newId,
  Op,
  OpError,
  type OpInput,
  type ProjectDoc,
  snapToFrame,
  sourceAfter,
  Track,
  type TrackRole,
} from "@picassio/core";
import { roleOf } from "../dock/place.ts";

/**
 * Turns what a person does on the timeline into operations. Nothing here touches the screen.
 *
 * With "close gaps" on, clips on the main track always sit one after another: edits there move what
 * follows. Other tracks keep their gaps.
 */

type Move = Extract<OpInput, { type: "clip.move" }>["moves"][number];

/** All operations, or null when the project would refuse them. */
export function tryOps(doc: ProjectDoc, ops: OpInput[]): ProjectDoc | null {
  try {
    return applyOps(
      doc,
      ops.map((op) => Op.parse(op)),
    );
  } catch (error) {
    if (error instanceof OpError) return null;
    throw error;
  }
}

export const mainTrack = (doc: ProjectDoc) => doc.tracks.find((t) => t.role === "main");
const isPacked = (track: Track, closeGaps: boolean) => closeGaps && track.role === "main";

/** A recorded voice that is not the sound of the main clips themselves. Pictures are then cut to it. */
function hasSeparateVoice(doc: ProjectDoc) {
  const ownSound = new Set(mainTrack(doc)?.clips.map((c) => (isSourced(c) ? c.assetId : "")));
  return doc.tracks.some(
    (t) => t.role === "voice" && t.clips.some((c) => isSourced(c) && !ownSound.has(c.assetId)),
  );
}

/**
 * How far a closing gap reaches. Clips on other tracks belong to the main clips and move with them,
 * except when a separate voice leads: shortening a picture must never cut the voice.
 */
const reach = (doc: ProjectDoc, track: Track): "track" | "all" =>
  track.role === "main" && !hasSeparateVoice(doc) ? "all" : "track";

// Where clips can go ------------------------------------------------------------------------------

export function accepts(track: Track, type: Clip["type"]) {
  if (track.locked) return false;
  if (type === "caption") return track.role === "captions";
  return track.role !== "captions" && (track.kind === "audio") === (type === "audio");
}

/** The free position nearest to `wanted`, given spans it may not fall inside. */
export function nearestFree(blocked: [number, number][], wanted: number, least: number): number {
  const spans: [number, number][] = [];
  for (const [from, to] of blocked.sort((a, b) => a[0] - b[0])) {
    const last = spans.at(-1);
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  const target = Math.max(least, wanted);
  const hit = spans.find(([from, to]) => target > from && target < to);
  if (!hit) return target;
  const [before, after] = hit;
  return before >= least && target - before <= after - target ? before : after;
}

/** Shifts a group as close to `wantedMs` as its new neighbours allow. */
function freeShift(
  group: { clip: Clip; target: Track }[],
  wantedMs: number,
  ignore: ReadonlySet<string>,
) {
  const blocked: [number, number][] = [];
  for (const { clip, target } of group) {
    for (const other of target.clips) {
      if (!ignore.has(other.id))
        blocked.push([other.startMs - clipEnd(clip), clipEnd(other) - clip.startMs]);
    }
  }
  return nearestFree(blocked, wantedMs, -Math.min(...group.map((g) => g.clip.startMs)));
}

/** Sets main clips one after another in this order, and takes what sits over them along. */
function pack(doc: ProjectDoc, main: Track, order: Clip[]): Move[] {
  const moves: Move[] = [];
  const shift = new Map<string, number>();
  let startMs = main.clips[0]?.startMs ?? 0;
  for (const clip of order) {
    if (clip.startMs !== startMs || !main.clips.includes(clip)) {
      moves.push({ clipId: clip.id, trackId: main.id, startMs });
    }
    if (main.clips.includes(clip)) shift.set(clip.id, startMs - clip.startMs);
    startMs += clip.durationMs;
  }
  return hasSeparateVoice(doc) ? moves : [...moves, ...followers(doc, main, shift, moves)];
}

function followers(doc: ProjectDoc, main: Track, shift: Map<string, number>, moved: Move[]) {
  const moves: Move[] = [];
  const busy = new Set(moved.map((m) => m.clipId));
  for (const track of doc.tracks) {
    if (track === main || track.locked || track.role === "music") continue;
    const next = track.clips
      .filter((clip) => !busy.has(clip.id))
      .map((clip) => {
        const owner = main.clips.findLast((c) => c.startMs <= clip.startMs);
        const staysPut = !owner || clip.durationMs > 2 * owner.durationMs;
        const by = staysPut ? 0 : (shift.get(owner.id) ?? 0);
        return { clip, startMs: Math.max(0, clip.startMs + by) };
      })
      .sort((a, b) => a.startMs - b.startMs);
    const collides = next.some((n, i) => {
      const before = next[i - 1];
      return before && before.startMs + before.clip.durationMs > n.startMs;
    });
    if (collides) continue;
    for (const { clip, startMs } of next) {
      if (startMs !== clip.startMs) moves.push({ clipId: clip.id, trackId: track.id, startMs });
    }
  }
  return moves;
}

/** Where in the row a carried clip goes: neighbours swap once its edge passes their middle. */
function slot(clips: Clip[], rowStartMs: number, startMs: number) {
  let start = rowStartMs;
  let index = 0;
  for (const clip of clips) {
    if (startMs < start + clip.durationMs / 2) break;
    start += clip.durationMs;
    index++;
  }
  return index;
}

// Edits -------------------------------------------------------------------------------------------

export interface MoveInput {
  ids: readonly string[];
  /** The clip under the pointer. */
  grabbed: string;
  /** Row the pointer is on. */
  trackId: string;
  shiftMs: number;
  closeGaps: boolean;
  /** Cut away what is in the way instead of going to the nearest free place. */
  overwrite?: boolean;
}

export function moveClips(doc: ProjectDoc, input: MoveInput): OpInput[] {
  const lead = findClip(doc, input.grabbed);
  if (!lead || lead.track.locked) return [];
  const hovered = doc.tracks.find((t) => t.id === input.trackId);
  const target = hovered && accepts(hovered, lead.clip.type) ? hovered : lead.track;
  let group = input.ids
    .map((id) => findClip(doc, id))
    .filter((found) => found !== null)
    .filter(({ track }) => !track.locked);

  if (isPacked(target, input.closeGaps)) {
    group = group.filter((g) => g.track === lead.track);
    const ids = new Set(group.map((g) => g.clip.id));
    const rest = target.clips.filter((c) => !ids.has(c.id));
    const moving = group.map((g) => g.clip).sort((a, b) => a.startMs - b.startMs);
    const first = moving[0]!;
    const index = slot(rest, target.clips[0]?.startMs ?? 0, first.startMs + input.shiftMs);
    // Clips picked here and there only come together once they really go somewhere.
    const stays = target.clips.indexOf(first) === index;
    const moves = pack(doc, target, stays ? target.clips : rest.toSpliced(index, 0, ...moving));
    return moves.length ? [{ type: "clip.move", moves }] : [];
  }

  const main = mainTrack(doc);
  if (main && input.closeGaps && lead.track !== main) group = group.filter((g) => g.track !== main);
  const rows = (type: Clip["type"]) => doc.tracks.filter((t) => accepts(t, type));
  const leadRows = rows(lead.clip.type);
  const step = leadRows.indexOf(target) - leadRows.indexOf(lead.track);
  const placed = group.map(({ clip, track }) => {
    const own = rows(clip.type);
    return { clip, track, target: own[own.indexOf(track) + step] };
  });
  const canChangeRow = placed.every(
    (p): p is typeof p & { target: Track } => !!p.target && !isPacked(p.target, input.closeGaps),
  );
  const landing = canChangeRow ? placed : placed.map((p) => ({ ...p, target: p.track }));

  const ids = new Set(landing.map((p) => p.clip.id));
  const least = -Math.min(...landing.map((p) => p.clip.startMs));
  const shift = Math.round(
    input.overwrite ? Math.max(least, input.shiftMs) : freeShift(landing, input.shiftMs, ids),
  );
  const moves = landing
    .filter((p) => shift !== 0 || p.target !== p.track)
    .map((p) => ({ clipId: p.clip.id, trackId: p.target.id, startMs: p.clip.startMs + shift }));
  if (!moves.length) return [];
  if (main && input.closeGaps && lead.track === main) {
    const left = main.clips.filter((c) => !ids.has(c.id));
    moves.push(...pack(doc, main, left).filter((m) => !ids.has(m.clipId)));
  }
  return [{ type: "clip.move", moves, overwrite: input.overwrite ?? false }];
}

export type TrimLimit = "source" | "neighbour" | null;

export function trimClip(
  doc: ProjectDoc,
  input: { clipId: string; edge: "start" | "end"; toMs: number; closeGaps: boolean },
): { ops: OpInput[]; limit: TrimLimit; edgeMs: number; durationMs: number } | null {
  const found = findClip(doc, input.clipId);
  if (!found || found.track.locked) return null;
  const { clip, track } = found;
  const packed = isPacked(track, input.closeGaps);
  const ripple = packed ? reach(doc, track) : "none";
  const step = Math.ceil(frameMs(doc.canvas));
  const index = track.clips.indexOf(clip);
  const start = clip.startMs;
  const end = clipEnd(clip);
  const done = (ops: OpInput[], limit: TrimLimit, edgeMs: number, durationMs: number) => ({
    ops: durationMs === clip.durationMs ? [] : ops,
    limit,
    edgeMs,
    durationMs,
  });

  if (input.edge === "end") {
    const asset = "assetId" in clip ? doc.assets[clip.assetId] : undefined;
    const source = start + maxDurationMs(clip, asset);
    const neighbour = packed ? Infinity : (track.clips[index + 1]?.startMs ?? Infinity);
    const toMs = Math.max(start + step, Math.min(input.toMs, source, neighbour));
    const limit = input.toMs > toMs ? (source <= neighbour ? "source" : "neighbour") : null;
    const ops: OpInput[] = [{ type: "clip.trim", clipId: clip.id, edge: "end", toMs, ripple }];
    return done(ops, limit, toMs, toMs - start);
  }

  const source = isSourced(clip) ? Math.ceil(start - clip.inMs / clip.speed) : -Infinity;
  const before = track.clips[index - 1];
  const neighbour = packed ? -Infinity : before ? clipEnd(before) : 0;
  const toMs = Math.min(end - step, Math.max(input.toMs, source, neighbour));
  const limit = input.toMs < toMs ? (source >= neighbour ? "source" : "neighbour") : null;
  const durationMs = end - toMs;
  if (!packed || toMs > start) {
    const ops: OpInput[] = [{ type: "clip.trim", clipId: clip.id, edge: "start", toMs, ripple }];
    return done(ops, limit, packed ? start : toMs, durationMs);
  }
  // The clip keeps its place and pushes the rest: show an earlier part, then grow at the end.
  const earlier = start - toMs;
  const ops: OpInput[] = [];
  if (isSourced(clip)) {
    const inMs = sourceAfter(clip, -earlier);
    ops.push({ type: "clip.update", clipId: clip.id, patch: { inMs } });
  }
  ops.push({ type: "clip.trim", clipId: clip.id, edge: "end", toMs: end + earlier, ripple });
  return done(ops, limit, start, durationMs);
}

export function removeClips(
  doc: ProjectDoc,
  ids: readonly string[],
  close: (track: Track) => boolean,
): OpInput[] {
  const ops: OpInput[] = [];
  // Main last: closing its gap may already cut clips on other tracks.
  const tracks = [...doc.tracks].sort((a, b) => +(a.role === "main") - +(b.role === "main"));
  for (const track of tracks) {
    if (track.locked) continue;
    const clipIds = track.clips.filter((c) => ids.includes(c.id)).map((c) => c.id);
    if (!clipIds.length) continue;
    ops.push({ type: "clip.remove", clipIds, ripple: close(track) ? reach(doc, track) : "none" });
  }
  return ops;
}

/** The empty time on a track at `atMs`, when something comes after it. */
export function gapAt(track: Track, atMs: number): { startMs: number; endMs: number } | null {
  const next = track.clips.find((c) => clipEnd(c) > atMs);
  if (!next || next.startMs <= atMs) return null;
  const before = track.clips[track.clips.indexOf(next) - 1];
  return { startMs: before ? clipEnd(before) : 0, endMs: next.startMs };
}

/**
 * Moves what follows a gap back over it. What belongs to the main clips goes along. What stands over
 * the gap itself stays, as long as there is room before the next clip; `lost` counts what had none.
 * `cut` counts videos and sounds that lose their middle, so that the rest stays in step.
 */
export function closeGapAt(
  doc: ProjectDoc,
  trackId: string,
  atMs: number,
): { ops: OpInput[]; lost: number; cut: number; behind: Track[] } {
  const nothing = { ops: [], lost: 0, cut: 0, behind: [] };
  const track = doc.tracks.find((t) => t.id === trackId);
  const gap = track && !track.locked && gapAt(track, atMs);
  if (!gap) return nothing;
  if (reach(doc, track) === "track") {
    const by = gap.startMs - gap.endMs;
    const later = track.clips.filter((c) => c.startMs >= gap.endMs);
    const moves = later.map((c) => ({ clipId: c.id, trackId, startMs: c.startMs + by }));
    return { ...nothing, ops: [{ type: "clip.move", moves }] };
  }
  const ops: OpInput[] = [{ type: "range.delete", ...gap }];
  const closed = tryOps(doc, ops);
  if (!closed) return nothing;
  let now: ProjectDoc = closed;
  let lost = 0;
  for (const { id, clips } of doc.tracks) {
    for (const clip of clips) {
      if (findClip(now, clip.id)) continue;
      const kept = shortenedToFit(doc, now.tracks.find((t) => t.id === id)!, clip);
      const back: OpInput[] = kept ? [{ type: "clip.add", trackId: id, clip: kept }] : [];
      const after = kept && tryOps(now, back);
      if (after) {
        ops.push(...back);
        now = after;
      } else lost++;
    }
  }
  return { ops, lost, cut: cutThrough(doc, gap).length, behind: leftBehind(doc, gap) };
}

/** The clip as it was in `doc`, ending where what came after it now begins. Null without room. */
function shortenedToFit(doc: ProjectDoc, track: Track, clip: Clip): Clip | null {
  const { clips } = findClip(doc, clip.id)!.track;
  const later = new Set(clips.slice(clips.indexOf(clip) + 1).map((c) => c.id));
  const next = track.clips.find((c) => later.has(c.id))?.startMs ?? Infinity;
  if (next >= clipEnd(clip)) return clip;
  if (next - clip.startMs < frameMs(doc.canvas)) return null;
  const trim: OpInput = { type: "clip.trim", clipId: clip.id, edge: "end", toMs: next };
  const cut = tryOps(doc, [trim]);
  return cut && findClip(cut, clip.id)!.clip;
}

export function splitClips(doc: ProjectDoc, ids: readonly string[], atMs: number): OpInput[] {
  // Both parts last a frame at least. Nobody could see or grab a shorter one.
  const least = Math.floor(frameMs(doc.canvas));
  const under = doc.tracks
    .filter((t) => !t.locked)
    .flatMap((track) => track.clips.map((clip) => ({ clip, track })))
    .filter(({ clip }) => atMs - clip.startMs >= least && clipEnd(clip) - atMs >= least);
  const chosen = under.filter(({ clip }) => ids.includes(clip.id));
  const main = under.filter(({ track }) => track.role === "main");
  const others = under.filter(({ track }) => track.role !== "music" && track.role !== "captions");
  return (chosen.length ? chosen : main.length ? main : others).map(({ clip }) => ({
    type: "clip.split",
    clipId: clip.id,
    atMs,
    newClipId: newId("clip"),
  }));
}

export function setSpeed(
  doc: ProjectDoc,
  clipId: string,
  speed: number,
  closeGaps: boolean,
): OpInput[] {
  const found = findClip(doc, clipId);
  if (!found || !isSourced(found.clip) || found.clip.speed === speed) return [];
  const { clip, track } = found;
  const wanted = (clip.durationMs * clip.speed) / speed;
  const durationMs = Math.max(snapToFrame(wanted, doc.canvas), Math.ceil(frameMs(doc.canvas)));
  const toMs = clip.startMs + durationMs;
  const packed = isPacked(track, closeGaps);
  const room =
    durationMs <= clip.durationMs || isFree(track, clip.startMs, durationMs, new Set([clip.id]));
  const ripple = packed ? reach(doc, track) : room ? "none" : "track";
  const change: OpInput = { type: "clip.update", clipId, patch: { speed } };
  const resize: OpInput = { type: "clip.trim", clipId, edge: "end", toMs, ripple };
  // Slower first shows less of the source, faster first needs less time: either way it always fits.
  if (durationMs === clip.durationMs) return [change];
  return durationMs > clip.durationMs ? [change, resize] : [resize, change];
}

/** Changes the speed of several clips. Each one starts from where the ones before it left things. */
export function setSpeeds(
  doc: ProjectDoc,
  ids: readonly string[],
  speed: number,
  closeGaps: boolean,
): OpInput[] {
  const all: OpInput[] = [];
  let now = doc;
  for (const id of ids) {
    const ops = setSpeed(now, id, speed, closeGaps);
    all.push(...ops);
    const next = tryOps(now, ops);
    // Saving them will say why it is not possible.
    if (!next) break;
    now = next;
  }
  return all;
}

export interface Copied {
  trackId: string;
  role: TrackRole;
  clip: Clip;
  asset?: AssetRef;
}

export function copyClips(doc: ProjectDoc, ids: readonly string[]): Copied[] {
  return doc.tracks.flatMap((track) =>
    track.clips
      .filter((c) => ids.includes(c.id))
      .map((clip) => ({
        trackId: track.id,
        role: track.role,
        clip,
        asset: "assetId" in clip ? doc.assets[clip.assetId] : undefined,
      })),
  );
}

/** Puts clips at a time, on the tracks they came from, keeping the distances between them. */
export function insertClips(
  doc: ProjectDoc,
  items: Copied[],
  atMs: number,
  closeGaps: boolean,
): { ops: OpInput[]; ids: string[] } {
  if (!items.length) return { ops: [], ids: [] };
  const ops: OpInput[] = [];
  const ids: string[] = [];
  let now = doc;
  const add = (...more: OpInput[]) => {
    ops.push(...more);
    now = applyOps(
      now,
      more.map((op) => Op.parse(op)),
    );
  };
  for (const { asset } of items) {
    if (asset && !now.assets[asset.id]) add({ type: "asset.add", asset });
  }
  const from = Math.min(...items.map((i) => i.clip.startMs));
  const group: { clip: Clip; target: Track }[] = [];
  for (const { trackId, role, clip } of items) {
    const usable = now.tracks.filter((t) => accepts(t, clip.type));
    let target = usable.find((t) => t.id === trackId) ?? usable.find((t) => t.role === role);
    // There is never a second main track.
    if (role === "main") target ??= usable[0];
    if (!target) {
      const added = newTrack(now, role === "main" ? "overlay" : role);
      add(added.op);
      target = now.tracks.find((t) => t.id === added.id)!;
    }
    const twin = { ...clip, id: newId("clip") };
    ids.push(twin.id);
    if (isPacked(target, closeGaps)) {
      const startMs = nearestCut(target, atMs + clip.startMs - from);
      add({
        type: "clip.add",
        trackId: target.id,
        clip: { ...twin, startMs },
        ripple: reach(now, target),
      });
    } else {
      group.push({ clip: twin, target });
    }
  }
  if (group.length) {
    const current = group.map((g) => ({
      ...g,
      target: now.tracks.find((t) => t.id === g.target.id)!,
    }));
    const shift = Math.round(freeShift(current, atMs - from, new Set()));
    for (const { clip, target } of current) {
      add({
        type: "clip.add",
        trackId: target.id,
        clip: { ...clip, startMs: clip.startMs + shift },
      });
    }
  }
  return { ops, ids };
}

/** The edge between main clips nearest to a time. */
export function nearestCut(track: Track, atMs: number): number {
  const cuts = [track.clips[0]?.startMs ?? 0, ...track.clips.map(clipEnd)];
  return cuts.reduce((best, cut) => (Math.abs(cut - atMs) < Math.abs(best - atMs) ? cut : best));
}

const IMAGE_MS = 4000;

/** Places media from the library: on the row it was dropped on, or the first one that can hold it. */
export function placeAsset(
  doc: ProjectDoc,
  asset: AssetRef,
  at: { trackId: string | null; ms: number; closeGaps: boolean },
): { ops: OpInput[]; ids: string[] } {
  const hovered = doc.tracks.find((t) => t.id === at.trackId);
  const type =
    asset.kind === "video" && hovered?.kind === "audio" && asset.hasAudio ? "audio" : asset.kind;
  const role = hovered && accepts(hovered, type) ? hovered.role : roleOf({ ...asset, kind: type });
  const clip = {
    type,
    id: newId("clip"),
    name: asset.name,
    assetId: asset.id,
    startMs: 0,
    durationMs: Math.max(1, asset.durationMs ?? IMAGE_MS),
    ...(type !== "audio" && {
      transform: { fit: hovered?.role === "overlay" ? "contain" : "cover" },
    }),
  } as ClipInput;
  const parsed = Op.parse({ type: "clip.add", trackId: "-", clip }) as Extract<
    Op,
    { type: "clip.add" }
  >;
  return insertClips(
    doc,
    [{ trackId: hovered?.id ?? "", role, clip: parsed.clip, asset }],
    snapToFrame(at.ms, doc.canvas),
    at.closeGaps,
  );
}

const TRACK_NAMES: Record<TrackRole, string> = {
  main: "Main",
  overlay: "Overlay",
  captions: "Captions",
  voice: "Voice",
  music: "Music",
  sfx: "Effects",
};

/** Overlays go above other pictures but under captions. Sound goes at the bottom. */
export function newTrack(doc: ProjectDoc, role: TrackRole): { id: string; op: OpInput } {
  const id = newId("trk");
  const same = doc.tracks.filter((t) => t.role === role).length;
  const kind = role === "voice" || role === "music" || role === "sfx" ? "audio" : "visual";
  const top = doc.tracks.findLastIndex((t) => t.kind === "visual" && t.role !== "captions");
  const track = Track.parse({
    id,
    kind,
    role,
    name: same ? `${TRACK_NAMES[role]} ${same + 1}` : TRACK_NAMES[role],
    captionStyle: role === "captions" ? {} : null,
  });
  return { id, op: { type: "track.add", track, ...(role === "overlay" && { index: top + 1 }) } };
}

export function detachAudio(doc: ProjectDoc, clipId: string): OpInput[] {
  const found = findClip(doc, clipId);
  if (!found) return [];
  const { startMs, durationMs } = found.clip;
  const free = doc.tracks.filter((t) => accepts(t, "audio") && isFree(t, startMs, durationMs));
  const target = free.find((t) => t.role === "voice") ?? free.find((t) => t.role !== "music");
  const detach = (trackId: string): OpInput => ({
    type: "clip.detachAudio",
    clipId,
    newClipId: newId("clip"),
    trackId,
  });
  if (target) return [detach(target.id)];
  const { id, op } = newTrack(doc, "voice");
  return [op, detach(id)];
}
