import { clipEnd, findClip, projectDurationMs, snapToFrame } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import * as act from "./commands.ts";
import { rowsOf, spoken, view, zoomTo, zoomToFit } from "./view.ts";

const ZOOM_STEP = 1.4;

/** Keys that work anywhere in the editor, except while typing or in a menu. */
export function shortcuts(editor: Editor): [combo: string, label: string, run: () => void][] {
  const doc = () => editor.getState().doc;
  const { seek, toggle } = playback.getState();
  const step = (frames: number) => {
    playback.getState().pause();
    const { fps } = doc().canvas;
    const at = Math.round((playback.getState().timeMs * fps) / 1000) + frames;
    seek(snapToFrame((at * 1000) / fps, doc().canvas));
  };
  const frame = () => 1000 / doc().canvas.fps;
  const zoom = (by: number) =>
    zoomTo(doc(), view.getState().pxPerMs * by, undefined, playback.getState().timeMs);
  const noClip = () => editor.getState().say("Go to a clip first, with Tab and the arrow keys.");
  return [
    // These three are here to be listed. `gridKey` does the work. They come first, so that away from a
    // clip T still adds text: the newest shortcut wins.
    ["g", "Move the clip you are on", noClip],
    ["t", "Trim the clip you are on", noClip],
    ["shift+f10", "Open the menu of the clip you are on", noClip],
    ["space", "Play or pause", toggle],
    ["left", "Back one frame", () => step(-1)],
    ["right", "Forward one frame", () => step(1)],
    ["shift+left", "Back ten frames", () => step(-10)],
    ["shift+right", "Forward ten frames", () => step(10)],
    ["up", "Previous cut", () => act.jumpToCut(editor, -1)],
    ["down", "Next cut", () => act.jumpToCut(editor, 1)],
    ["home", "Go to the start", () => seek(0)],
    ["end", "Go to the end", () => seek(projectDurationMs(doc()))],
    ["t", "Add text", () => act.addText(editor)],
    ["s", "Split at the playhead", () => act.split(editor)],
    ["mod+b", "Split at the playhead", () => act.split(editor)],
    ["q", "Trim start to the playhead", () => act.trimToPlayhead(editor, "start")],
    ["w", "Trim end to the playhead", () => act.trimToPlayhead(editor, "end")],
    ["delete", "Delete", () => act.remove(editor)],
    ["backspace", "Delete", () => act.remove(editor)],
    ["shift+delete", "Delete, with the opposite gap rule", () => act.remove(editor, true)],
    ["shift+backspace", "Delete, with the opposite gap rule", () => act.remove(editor, true)],
    ["mod+c", "Copy", () => act.copy(editor)],
    ["mod+x", "Cut", () => act.cut(editor)],
    ["mod+v", "Paste", () => act.paste(editor)],
    ["mod+d", "Duplicate", () => act.duplicate(editor)],
    ["mod+a", "Select all", () => act.selectAll(editor)],
    ["shift+a", "Select everything from here on", () => act.selectOnwards(editor)],
    [",", "Move one frame earlier", () => act.nudge(editor, -frame())],
    [".", "Move one frame later", () => act.nudge(editor, frame())],
    ["shift+m", "Mute the clip", () => act.toggleMute(editor)],
    ["m", "Add a marker", () => act.addMarker(editor)],
    ["n", "Snapping on or off", () => view.setState((s) => ({ snapping: !s.snapping }))],
    ["p", "Close gaps on or off", () => view.setState((s) => ({ closeGaps: !s.closeGaps }))],
    ["=", "Zoom in", () => zoom(ZOOM_STEP)],
    ["-", "Zoom out", () => zoom(1 / ZOOM_STEP)],
    ["shift+z", "Zoom to fit", () => zoomToFit(doc())],
    ["escape", "Select nothing", () => editor.getState().select([])],
  ];
}

// While a clip has focus --------------------------------------------------------------------------

type Mode = "move" | "start" | "end" | null;
let mode: Mode = null;

const MODE_HELP = {
  move: "Moving. Arrow keys move the clip, Enter ends.",
  start: "Trimming the start. Arrow keys trim, Tab switches to the end, Enter ends.",
  end: "Trimming the end. Arrow keys trim, Tab switches to the start, Enter ends.",
};

/** Moves between clips with the arrow keys, and moves or trims the focused one without a pointer. */
export function gridKey(
  e: KeyboardEvent,
  editor: Editor,
  focus: (clipId: string) => void,
  announce: (text: string) => void,
) {
  const clipId = (e.target as HTMLElement).dataset?.clip;
  if (!clipId || e.ctrlKey || e.metaKey || e.altKey) return;
  const { doc, select, selection } = editor.getState();
  const rows = rowsOf(doc);
  const row = rows.findIndex((t) => t.clips.some((c) => c.id === clipId));
  const track = rows[row];
  if (!track) return;
  const index = track.clips.findIndex((c) => c.id === clipId);
  const clip = track.clips[index]!;
  const handled = () => {
    e.preventDefault();
    e.stopPropagation();
  };
  const enter = (next: Mode) => {
    mode = next;
    if (!selection.includes(clipId)) select([clipId]);
    announce(next ? MODE_HELP[next] : "Done.");
    handled();
  };

  // A Mac has no key for this, and elsewhere the browser would open it away from the clip.
  if (e.key === "F10" && e.shiftKey) {
    const target = e.target as HTMLElement;
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    const { left, bottom } = target.getBoundingClientRect();
    // A long clip can start behind the track names.
    const names = target.closest("[role=row]")!.querySelector("[role=rowheader]")!;
    const from = Math.max(names.getBoundingClientRect().right, left);
    const at = { clientX: from + 8, clientY: bottom - 4 };
    const press = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ...at });
    target.dispatchEvent(press);
    return handled();
  }
  if (e.key === "g") return enter("move");
  if (e.key === "t") return enter("end");
  if (mode && e.key === "Enter") return enter(null);
  if (mode && e.key === "Escape") return enter(null);
  if (mode && mode !== "move" && e.key === "Tab") return enter(mode === "end" ? "start" : "end");
  if (e.key === " ") {
    select([clipId], e.shiftKey ? "toggle" : "replace");
    return handled();
  }
  const sideways = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const vertical = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!sideways && !vertical) return;
  handled();
  const frames = (sideways ?? 0) * (e.shiftKey ? 10 : 1);
  if (mode === "move") {
    if (sideways) act.nudge(editor, (frames * 1000) / doc.canvas.fps);
    else act.changeTrack(editor, vertical as 1 | -1);
    const now = findClip(editor.getState().doc, clipId)!;
    announce(`${now.track.name}, starts at ${spoken(now.clip.startMs, doc.canvas.fps)}`);
    requestAnimationFrame(() => focus(clipId));
    return;
  }
  if (mode) {
    if (!sideways) return;
    act.trimBy(editor, clipId, mode, frames);
    const { doc: trimmed } = editor.getState();
    announce(spoken(findClip(trimmed, clipId)!.clip.durationMs, doc.canvas.fps));
    return;
  }
  if (sideways) {
    const next = track.clips[index + sideways];
    if (next) focus(next.id);
    return;
  }
  for (let r = row + vertical!; rows[r]; r += vertical!) {
    const { clips } = rows[r]!;
    if (!clips.length) continue;
    const near = clips.find((c) => clipEnd(c) > clip.startMs) ?? clips.at(-1)!;
    return focus(near.id);
  }
}

/** The clip that had the focus when the open menu opened. A press of a pointer takes the focus away first. */
let menuOf: string | undefined;
export const menuOpens = () => {
  menuOf = (document.activeElement as HTMLElement | null)?.dataset.clip;
};
export const menuCloses = () => {
  menuOf = undefined;
};

/** When the focused clip is deleted, by anyone, focus goes to the clip that follows, or to the grid. */
export function keepFocus(editor: Editor, grid: HTMLElement, focus: (clipId: string) => void) {
  return editor.subscribe((now, before) => {
    const { activeElement } = document;
    if (!(activeElement instanceof HTMLElement)) return;
    const clipId = activeElement.closest("[role=menu]") ? menuOf : activeElement.dataset.clip;
    if (!clipId || now.doc === before.doc || findClip(now.doc, clipId)) return;
    const gone = findClip(before.doc, clipId);
    if (!gone) return;
    const left = now.doc.tracks.find((t) => t.id === gone.track.id)?.clips ?? [];
    const near = left.find((c) => clipEnd(c) > gone.clip.startMs) ?? left.at(-1);
    requestAnimationFrame(() => {
      if (near) focus(near.id);
      if (!grid.contains(document.activeElement)) grid.focus();
    });
  });
}

/** Leaving the clip ends moving or trimming. */
export const endKeyMode = () => {
  mode = null;
};
