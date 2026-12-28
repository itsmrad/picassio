import {
  type Clip,
  clipEnd,
  findClip,
  isSourced,
  newId,
  type ProjectDoc,
  snapToFrame,
  type Track,
  type Transition,
} from "@picassio/core";
import { typeInto } from "../dock/open.ts";
import { placeClip } from "../dock/place.ts";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import {
  type Copied,
  closeGapAt,
  copyClips,
  detachAudio,
  gapAt,
  insertClips,
  mainTrack,
  moveClips,
  removeClips,
  setSpeeds,
  splitClips,
  trimClip,
} from "./edit.ts";
import { view } from "./view.ts";

/** What buttons, menus, and keys do. Each one is a single step to undo. */

let clipboard: Copied[] = [];
export const hasCopied = () => clipboard.length > 0;

const closeGaps = () => view.getState().closeGaps;
const plural = (n: number, one: string) => (n === 1 ? one : `${n} clips`);

export const playheadFrame = (doc: ProjectDoc) =>
  snapToFrame(playback.getState().timeMs, doc.canvas);

export function split(editor: Editor) {
  const { doc, selection, commit, say } = editor.getState();
  const ops = splitClips(doc, selection, playheadFrame(doc));
  if (!ops.length) return say("Move the playhead over a clip to split it.");
  commit("Split", ops);
}

const TEXT_MS = 3000;
/** Adds words at the playhead, ready to type over. */
export function addText(editor: Editor) {
  const { doc, commit, select } = editor.getState();
  const text = { type: "text" as const, text: "Your text", durationMs: TEXT_MS };
  const { ops, clipId } = placeClip(doc, text, "overlay", playheadFrame(doc));
  if (!commit("Add text", ops)) return;
  select([clipId]);
  typeInto(clipId);
}

/** `flip` does the opposite of the "close gaps" setting, once. */
export function remove(editor: Editor, flip = false) {
  const { doc, selection, commit, say } = editor.getState();
  const main = mainTrack(doc);
  if (!selection.length) {
    return main && inGap(doc, main.id) ? closeGap(editor, main.id) : say("Select a clip first.");
  }
  const ops = removeClips(
    doc,
    selection,
    (track) => (track.role === "main" && closeGaps()) !== flip,
  );
  if (!ops.length) return explainLocked(editor);
  commit(`Delete ${plural(selection.length, "clip")}`, ops);
}

/** Whether the playhead stands in an empty place of this track that something follows. */
export const inGap = (doc: ProjectDoc, trackId: string) => {
  const track = doc.tracks.find((t) => t.id === trackId);
  return !!track && !track.locked && gapAt(track, playheadFrame(doc)) !== null;
};

export function closeGap(editor: Editor, trackId: string) {
  const { doc, commit } = editor.getState();
  const ops = closeGapAt(doc, trackId, playheadFrame(doc));
  if (ops.length) commit("Close gap", ops);
}

export function copy(editor: Editor) {
  const { doc, selection } = editor.getState();
  if (selection.length) clipboard = copyClips(doc, selection);
}

export function cut(editor: Editor) {
  copy(editor);
  remove(editor);
}

export function paste(editor: Editor) {
  const { doc } = editor.getState();
  insert(editor, "Paste", clipboard, playheadFrame(doc));
}

export function duplicate(editor: Editor) {
  const { doc, selection } = editor.getState();
  const items = copyClips(doc, selection);
  if (items.length)
    insert(editor, "Duplicate", items, Math.max(...items.map((i) => clipEnd(i.clip))));
}

function insert(editor: Editor, label: string, items: Copied[], atMs: number) {
  const { doc, commit, select } = editor.getState();
  const { ops, ids } = insertClips(doc, items, atMs, closeGaps());
  if (ops.length && commit(label, ops)) select(ids);
}

export function selectAll(editor: Editor) {
  const { doc, select } = editor.getState();
  select(doc.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id)));
}

/** Selects everything that starts with the first selected clip or later, to make or close room. */
export function selectOnwards(editor: Editor) {
  const { doc, selection, select } = editor.getState();
  const starts = selection.map((id) => findClip(doc, id)?.clip.startMs ?? 0);
  const from = starts.length ? Math.min(...starts) : playheadFrame(doc);
  const tracks = doc.tracks.filter((t) => !t.locked);
  select(tracks.flatMap((t) => t.clips.filter((c) => c.startMs >= from).map((c) => c.id)));
}

/** Trims the selected clips, or the main one under the playhead, to the playhead. */
export function trimToPlayhead(editor: Editor, edge: "start" | "end") {
  const { doc, selection, commit, say } = editor.getState();
  const toMs = playheadFrame(doc);
  const under = doc.tracks.flatMap((track) =>
    track.clips
      .filter((c) => c.startMs < toMs && clipEnd(c) > toMs)
      .map((clip) => ({ id: clip.id, main: track.role === "main" })),
  );
  const chosen = under.filter((c) => selection.includes(c.id));
  const [target] = chosen.length ? chosen : under.filter((c) => c.main);
  if (!target) return say("Move the playhead over a clip to trim it.");
  const trim = trimClip(doc, { clipId: target.id, edge, toMs, closeGaps: closeGaps() });
  if (!trim?.ops.length) return explainLocked(editor);
  const start = findClip(doc, target.id)!.clip.startMs;
  if (commit("Trim", trim.ops) && edge === "start" && trim.edgeMs === start) {
    playback.getState().seek(start);
  }
}

export function trimBy(editor: Editor, clipId: string, edge: "start" | "end", frames: number) {
  const { doc, commit } = editor.getState();
  const found = findClip(doc, clipId);
  if (!found) return;
  const from = edge === "start" ? found.clip.startMs : clipEnd(found.clip);
  const toMs = Math.round(from + (frames * 1000) / doc.canvas.fps);
  const trim = trimClip(doc, { clipId, edge, toMs, closeGaps: closeGaps() });
  if (trim?.ops.length) commit("Trim", trim.ops);
}

/** The earliest selected clip on the track of the clip that was picked first. */
function firstSelected(editor: Editor) {
  const { doc, selection } = editor.getState();
  const found = selection[0] ? findClip(doc, selection[0]) : null;
  if (!found) return null;
  const clip = found.track.clips.find((c) => selection.includes(c.id))!;
  return { clip, track: found.track };
}

/** Moves the selection by a time, or one place along the main track. */
export function nudge(editor: Editor, shiftMs: number) {
  const found = firstSelected(editor);
  if (!found) return;
  const { clip, track } = found;
  const { doc } = editor.getState();
  let by = snapToFrame(clip.startMs + shiftMs, doc.canvas) - clip.startMs;
  if (track.role === "main" && closeGaps()) {
    const { selection } = editor.getState();
    const others = track.clips.filter((c) => !selection.includes(c.id) || c === clip);
    const next = others[others.indexOf(clip) + Math.sign(shiftMs)];
    if (!next) return;
    by = Math.sign(shiftMs) * next.durationMs;
  }
  moveBy(editor, found, by);
}

function moveBy(editor: Editor, { clip, track }: { clip: Clip; track: Track }, shiftMs: number) {
  const { doc, selection, commit } = editor.getState();
  const ops = moveClips(doc, {
    ids: selection,
    grabbed: clip.id,
    trackId: track.id,
    shiftMs,
    closeGaps: closeGaps(),
  });
  if (ops.length) commit("Move", ops);
}

export function moveToPlayhead(editor: Editor) {
  const found = firstSelected(editor);
  if (found) moveBy(editor, found, playheadFrame(editor.getState().doc) - found.clip.startMs);
}

/** Moves the selection to the next track up or down that can hold it. */
export function changeTrack(editor: Editor, direction: 1 | -1) {
  const { doc, selection, commit } = editor.getState();
  const found = selection[0] ? findClip(doc, selection[0]) : null;
  if (!found) return;
  const from = doc.tracks.indexOf(found.track);
  // Later visual tracks are drawn higher up; later sound tracks lower down.
  const step = found.track.kind === "visual" ? -direction : direction;
  const target = doc.tracks[from + step];
  if (!target) return;
  const ops = moveClips(doc, {
    ids: selection,
    grabbed: found.clip.id,
    trackId: target.id,
    shiftMs: 0,
    closeGaps: closeGaps(),
  });
  if (ops.length) commit("Move to another track", ops);
}

export function changeSpeed(editor: Editor, speed: number) {
  const { selection, doc, commit } = editor.getState();
  const ops = setSpeeds(doc, selection, speed, closeGaps());
  if (ops.length) commit("Change speed", ops);
}

const FADE_MS = 500;
/** Titles and pictures in the selection have no sound to fade. */
export function addFades(editor: Editor) {
  const { doc, selection, commit } = editor.getState();
  const clips = selection.map((id) => findClip(doc, id)?.clip).filter((c) => c && isSourced(c));
  commit(
    "Add fades",
    clips.map((c) => {
      const ms = Math.min(FADE_MS, Math.floor(c!.durationMs / 2));
      return { type: "clip.update", clipId: c!.id, patch: { fadeInMs: ms, fadeOutMs: ms } };
    }),
  );
}

export function setTransition(editor: Editor, clipId: string, transitionIn: Transition | null) {
  editor
    .getState()
    .commit(transitionIn ? "Change transition" : "Remove transition", [
      { type: "clip.update", clipId, patch: { transitionIn } },
    ]);
}

export function detach(editor: Editor, clipId: string) {
  const { doc, commit } = editor.getState();
  commit("Detach audio", detachAudio(doc, clipId));
}

export function addMarker(editor: Editor) {
  const { doc, commit, say } = editor.getState();
  const atMs = playheadFrame(doc);
  if (doc.markers.some((m) => m.atMs === atMs)) return say("There is already a marker here.");
  const marker = { id: newId("mrk"), atMs, name: `Marker ${doc.markers.length + 1}` };
  commit("Add marker", [{ type: "markers.set", markers: [...doc.markers, marker] }]);
}

/** Jumps to the nearest edge of a main clip or a marker. */
export function jumpToCut(editor: Editor, direction: 1 | -1) {
  const { doc } = editor.getState();
  const now = playback.getState().timeMs;
  const tracks = doc.tracks.filter((t) => t.role === "main" && t.clips.length);
  const cuts = (tracks.length ? tracks : doc.tracks)
    .flatMap((t) => t.clips.flatMap((c) => [c.startMs, clipEnd(c)]))
    .concat(0, ...doc.markers.map((m) => m.atMs));
  const ahead = cuts.filter((c) => (direction > 0 ? c > now + 1 : c < now - 1));
  if (ahead.length)
    playback.getState().seek(direction > 0 ? Math.min(...ahead) : Math.max(...ahead));
}

export const whyLocked = (track: Track) =>
  `${track.name} is locked. Unlock it to change its clips.`;

function explainLocked(editor: Editor) {
  const { doc, selection, say } = editor.getState();
  const locked = selection.map((id) => findClip(doc, id)?.track).find((t) => t?.locked);
  if (locked) say(whyLocked(locked));
}

export const closesGaps = closeGaps;

export function toggleMute(editor: Editor) {
  const { doc, selection, commit } = editor.getState();
  const clips = selection.map((id) => findClip(doc, id)?.clip).filter((c) => c && isSourced(c));
  const muted = !clips.every((c) => c && isSourced(c) && c.muted);
  if (!clips.length) return;
  commit(
    muted ? "Mute" : "Unmute",
    clips.map((c) => ({ type: "clip.update", clipId: c!.id, patch: { muted } })),
  );
}
