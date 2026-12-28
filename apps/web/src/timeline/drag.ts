import {
  type Clip,
  clipEnd,
  findClip,
  isSourced,
  type OpInput,
  overlaps,
  type ProjectDoc,
  snapToFrame,
} from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import { whyLocked } from "./commands.ts";
import { accepts, moveClips, newTrack, trimClip, tryOps } from "./edit.ts";
import { createSnapper } from "./snap.ts";
import {
  endDrag,
  headerPx,
  ROW_GAP_PX,
  rowHeight,
  rowsOf,
  TOP_PX,
  timecode,
  view,
} from "./view.ts";

/**
 * Everything done with the pointer. One listener on the timeline starts a drag; from then on the
 * window follows it, so a clip may jump between tracks without losing the pointer.
 */

const START_PX = 3;
const EDGE_PX = 36;

interface Point {
  x: number;
  y: number;
  alt: boolean;
  mod: boolean;
}

interface Gesture {
  /** Called once per screen frame at most, only after the pointer has really moved. */
  move(at: Point): void;
  /** `at` is null when the pointer never moved: a click. */
  end(at: Point | null): void;
  cancel(): void;
  /** Vertical drags stay where they are. */
  scrolls?: boolean;
}

let cancelCurrent: (() => void) | null = null;
/** Ends a drag without keeping it, for when the timeline goes away. */
export const cancelDrag = () => cancelCurrent?.();

/**
 * Runs a drag until the button is released. `begin` works out a gesture from the project as it is.
 * It is called again when someone else changes the project meanwhile, so the drag always continues
 * from what is really there. It returns null when the thing being dragged is gone.
 */
function follow(
  start: PointerEvent,
  scroller: HTMLElement,
  editor: Editor,
  begin: (doc: ProjectDoc) => Gesture | null,
) {
  const first = begin(editor.getState().settled);
  if (!first) return;
  cancelDrag();
  let gesture = first;
  let last = pointOf(start);
  let moved = false;
  let frame = 0;
  const step = () => {
    frame = 0;
    if (gesture.scrolls !== false && scrollAtEdge(scroller, last))
      frame = requestAnimationFrame(step);
    gesture.move(last);
  };
  const stop = (finish: () => void) => {
    cancelAnimationFrame(frame);
    scroller.style.cursor = "";
    scroller.classList.remove("dragging");
    cancelCurrent = null;
    unsubscribe();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    finish();
    endDrag();
  };
  const cancel = () => stop(() => gesture.cancel());
  const finish = () => {
    if (moved) gesture.move(last);
    stop(() => gesture.end(moved ? last : null));
  };
  const unsubscribe = editor.subscribe((now, before) => {
    if (now.settled === before.settled) return;
    const next = begin(now.settled);
    if (!next) {
      cancel();
      return now.say("This changed while you were dragging it, so the drag stopped.");
    }
    gesture = next;
    if (!moved) return;
    if (now.doc !== now.settled) now.preview([]);
    gesture.move(last);
  });
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    // The button was released where the page could not see it.
    if (!e.buttons) return finish();
    last = pointOf(e);
    if (!moved && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < START_PX)
      return;
    if (!moved) {
      view.setState({ dragging: true });
      // Nothing reacts to a finger that passes, and a cover would stop it from scrolling.
      if (start.pointerType !== "touch") scroller.classList.add("dragging");
    }
    moved = true;
    frame ||= requestAnimationFrame(step);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    last = pointOf(e);
    finish();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return cancel();
    }
    last = { ...last, alt: e.altKey, mod: e.ctrlKey || e.metaKey };
    if (e.key === "Alt") e.preventDefault();
    if (moved) frame ||= requestAnimationFrame(step);
  };
  cancelCurrent = cancel;
  // Clips do not notice the pointer during a drag, so what it looks like is kept here.
  if (start.target instanceof Element)
    scroller.style.cursor = getComputedStyle(start.target).cursor;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);
}

/** The clip, unless it was removed or locked. */
function draggable(doc: ProjectDoc, clipId: string) {
  const found = findClip(doc, clipId);
  return found && !found.track.locked ? found : null;
}

const pointOf = (e: PointerEvent): Point => ({
  x: e.clientX,
  y: e.clientY,
  alt: e.altKey,
  mod: e.ctrlKey || e.metaKey,
});

function scrollAtEdge(scroller: HTMLElement, { x, y }: Point): boolean {
  const box = scroller.getBoundingClientRect();
  const push = (at: number, low: number, high: number) =>
    at < low + EDGE_PX
      ? (at - low - EDGE_PX) / 3
      : at > high - EDGE_PX
        ? (at - high + EDGE_PX) / 3
        : 0;
  const before = [scroller.scrollLeft, scroller.scrollTop];
  scroller.scrollLeft += Math.max(-24, Math.min(24, push(x, box.left + headerPx(), box.right)));
  scroller.scrollTop += Math.max(-8, Math.min(8, push(y, box.top + TOP_PX, box.bottom)));
  return before[0] !== scroller.scrollLeft || before[1] !== scroller.scrollTop;
}

/** Time under the pointer. Can be negative while it is over the track names. */
export function timeAt(scroller: HTMLElement, x: number): number {
  const left = scroller.getBoundingClientRect().left + headerPx();
  return (x - left + scroller.scrollLeft) / view.getState().pxPerMs;
}

/** Top of each row below the ruler and markers. Rows do not change height, so a drag may keep this. */
export function rowTops(doc: ProjectDoc) {
  let top = 0;
  return rowsOf(doc).map((track) => {
    const row = { track, top, bottom: top + rowHeight(track) };
    top = row.bottom + ROW_GAP_PX;
    return row;
  });
}

const contentY = (scroller: HTMLElement, y: number) =>
  y - scroller.getBoundingClientRect().top - TOP_PX + scroller.scrollTop;

type Rows = ReturnType<typeof rowTops>;

export const rowAt = (rows: Rows, y: number) =>
  rows.find((r) => y < r.bottom + ROW_GAP_PX) ?? rows.at(-1);

/** The nearest row that can hold a clip of this type. */
function rowFor(rows: Rows, y: number, type: Clip["type"]) {
  const away = (r: Rows[number]) => Math.max(r.top - y, y - r.bottom, 0);
  return rows
    .filter((r) => accepts(r.track, type))
    .reduce<Rows[number] | undefined>(
      (best, r) => (best && away(best) <= away(r) ? best : r),
      undefined,
    );
}

const signed = (ms: number, fps: number) => `${ms < 0 ? "-" : "+"}${timecode(ms, fps)}`;

// The drags ---------------------------------------------------------------------------------------

export function startDrag(e: PointerEvent, target: Element, editor: Editor, scroller: HTMLElement) {
  if (e.button !== 0) return;
  if (target.closest("[data-cut]")) return;
  const part = target.closest<HTMLElement>("[data-part], [data-clip]")?.dataset.part;
  const clipId = target.closest<HTMLElement>("[data-clip]")?.dataset.clip;
  if (part === "ruler") return scrub(e, editor, scroller);
  if (part === "marker")
    return dragMarker(
      e,
      editor,
      scroller,
      target.closest<HTMLElement>("[data-marker]")!.dataset.marker!,
    );
  if (part === "lane") return drawMarquee(e, editor, scroller);
  if (!clipId) return;
  const found = findClip(editor.getState().doc, clipId);
  if (!found) return;
  // A finger on a clip may be about to scroll. The first tap selects, and then it can be dragged.
  const chosen = editor.getState().selection.includes(clipId);
  if (e.pointerType === "touch" && !chosen) return tap(e, editor, scroller, clipId);
  if (found.track.locked) return holdLocked(e, editor, scroller, clipId);
  if (part === "trim-start" || part === "trim-end")
    return dragEdge(e, editor, scroller, clipId, part === "trim-start" ? "start" : "end");
  if (part === "fade-in" || part === "fade-out")
    return dragFade(e, editor, scroller, clipId, part === "fade-in" ? "fadeInMs" : "fadeOutMs");
  if (part === "gain") return dragGain(e, editor, scroller, clipId);
  dragClip(e, editor, scroller, clipId);
}

/** Chooses clips on press. Returns what a plain click on an already selected clip should do. */
function pick(e: PointerEvent, editor: Editor, clipId: string): () => void {
  const { doc, selection, select } = editor.getState();
  const nothing = () => {};
  if (e.ctrlKey || e.metaKey) {
    select([clipId], "toggle");
    return nothing;
  }
  if (e.shiftKey && selection.length) {
    const { track, clip } = findClip(doc, clipId)!;
    const anchor = findClip(doc, selection[0]!)?.clip ?? clip;
    const from = Math.min(anchor.startMs, clip.startMs);
    const to = Math.max(clipEnd(anchor), clipEnd(clip));
    const between = track.clips.filter((c) => c.startMs >= from && clipEnd(c) <= to);
    select([...new Set([...selection, ...between.map((c) => c.id), clipId])]);
    return nothing;
  }
  if (!selection.includes(clipId)) {
    select([clipId]);
    return nothing;
  }
  return () => select([clipId]);
}

const HOLD_MS = 500;
/** Selects on letting go, or when held long enough for the menu to open. */
function tap(e: PointerEvent, editor: Editor, scroller: HTMLElement, clipId: string) {
  const choose = () => pick(e, editor, clipId);
  const held = setTimeout(choose, HOLD_MS);
  const cancel = () => clearTimeout(held);
  follow(e, scroller, editor, () => ({
    move: cancel,
    end(at) {
      cancel();
      if (!at) choose();
    },
    cancel,
    scrolls: false,
  }));
}

function holdLocked(e: PointerEvent, editor: Editor, scroller: HTMLElement, clipId: string) {
  const onClick = pick(e, editor, clipId);
  follow(e, scroller, editor, (doc) => {
    const found = findClip(doc, clipId);
    return (
      found && {
        move() {},
        end: (at) => (at ? editor.getState().say(whyLocked(found.track)) : onClick()),
        cancel() {},
        scrolls: false,
      }
    );
  });
}

function dragClip(e: PointerEvent, editor: Editor, scroller: HTMLElement, clipId: string) {
  const onClick = pick(e, editor, clipId);
  const { selection, doc: before } = editor.getState();
  if (!selection.includes(clipId)) return;
  /** Where on the clip the pointer holds it. */
  const heldAt = timeAt(scroller, e.clientX) - findClip(before, clipId)!.clip.startMs;
  const { closeGaps } = view.getState();

  follow(e, scroller, editor, (doc) => {
    const found = draggable(doc, clipId);
    if (!found) return null;
    const { clip, track } = found;
    const rows = rowTops(doc);
    const moving = selection.map((id) => findClip(doc, id)?.clip).filter((c) => c !== undefined);
    const first = Math.min(...moving.map((c) => c.startMs));
    const last = Math.max(...moving.map(clipEnd));
    const edges = [...new Set([clip.startMs, clipEnd(clip), first, last])];
    const snap = createSnapper(doc, new Set(selection), playback.getState().timeMs);
    let ops: OpInput[] = [];

    return {
      move({ x, y, alt, mod }) {
        const { pxPerMs, snapping } = view.getState();
        const top = contentY(scroller, y);
        const row = rowFor(rows, top, clip.type);
        const visual = track.kind === "visual" && track.role !== "captions";
        const above = visual && top < -ROW_GAP_PX;
        const below = clip.type === "audio" && top > (rows.at(-1)?.bottom ?? 0) + ROW_GAP_PX;
        const wanted = Math.max(-first, timeAt(scroller, x) - heldAt - clip.startMs);
        const packs = row?.track.role === "main" && closeGaps;
        const nudge = snap(
          edges.map((edge) => edge + wanted),
          pxPerMs,
          snapping !== alt && !packs,
        );
        const shiftMs =
          snapToFrame(clip.startMs + wanted + nudge.shiftMs, doc.canvas) - clip.startMs;
        // A snapped edge may sit between two frames when it follows a source that ended there.
        const exact = nudge.lineMs === null ? shiftMs : Math.round(wanted + nudge.shiftMs);
        const input = {
          ids: selection,
          grabbed: clipId,
          trackId: row?.track.id ?? track.id,
          closeGaps,
        };

        if (above || below) {
          const added = newTrack(doc, above ? "overlay" : track.role);
          ops = [added.op];
          const withTrack = tryOps(doc, ops)!;
          const ids = track.clips.filter((c) => selection.includes(c.id)).map((c) => c.id);
          ops.push(...moveClips(withTrack, { ...input, ids, trackId: added.id, shiftMs: exact }));
          editor.getState().preview([]);
        } else {
          const next = moveClips(doc, { ...input, shiftMs: exact, overwrite: mod });
          if (JSON.stringify(next) !== JSON.stringify(ops) && editor.getState().preview(next))
            ops = next;
        }
        const now = findClip(editor.getState().doc, clipId)?.clip.startMs ?? clip.startMs;
        const { fps } = doc.canvas;
        view.setState({
          newTrack: above ? "above" : below ? "below" : null,
          snapMs: nudge.lineMs,
          // On the main track the others make room, which says it all.
          hint:
            packs || above || below
              ? null
              : {
                  text: `${timecode(now, fps)}   ${signed(now - clip.startMs, fps)}`,
                  x,
                  y,
                  warn: false,
                },
          lifted: packs || above || below ? { id: clipId, startMs: clip.startMs + wanted } : null,
        });
      },
      end(at) {
        if (!at) return onClick();
        editor.getState().preview(null);
        if (ops.length)
          editor.getState().commit(moving.length > 1 ? "Move clips" : "Move clip", ops);
      },
      cancel: () => editor.getState().preview(null),
    };
  });
}

function dragEdge(
  e: PointerEvent,
  editor: Editor,
  scroller: HTMLElement,
  clipId: string,
  edge: "start" | "end",
) {
  const { selection, select } = editor.getState();
  if (!selection.includes(clipId)) select([clipId]);
  const grabbedAt = timeAt(scroller, e.clientX);

  follow(e, scroller, editor, (doc) => {
    const clip = draggable(doc, clipId)?.clip;
    if (!clip) return null;
    const from = edge === "start" ? clip.startMs : clipEnd(clip);
    const snap = createSnapper(doc, new Set([clipId]), playback.getState().timeMs);
    const { fps } = doc.canvas;
    let ops: OpInput[] = [];

    return {
      move({ x, y, alt }) {
        const { pxPerMs, snapping, closeGaps } = view.getState();
        const wanted = from + timeAt(scroller, x) - grabbedAt;
        const { shiftMs, lineMs } = snap([wanted], pxPerMs, snapping !== alt);
        const toMs =
          lineMs ?? Math.round((Math.round(((wanted + shiftMs) * fps) / 1000) * 1000) / fps);
        const trim = trimClip(doc, { clipId, edge, toMs, closeGaps });
        if (!trim || !editor.getState().preview(trim.ops)) return;
        ops = trim.ops;
        const change = trim.durationMs - clip.durationMs;
        const ended = trim.limit === "source";
        view.setState({
          snapMs: trim.limit ? null : lineMs,
          peekMs: edge === "start" ? trim.edgeMs : trim.edgeMs - 1000 / fps,
          hint: {
            text: ended
              ? "No more footage"
              : `${timecode(trim.durationMs, fps)} long   ${signed(change, fps)}`,
            x,
            y,
            warn: ended,
          },
        });
      },
      end(at) {
        editor.getState().preview(null);
        if (at && ops.length) editor.getState().commit("Trim", ops);
      },
      cancel: () => editor.getState().preview(null),
    };
  });
}

function dragFade(
  e: PointerEvent,
  editor: Editor,
  scroller: HTMLElement,
  clipId: string,
  field: "fadeInMs" | "fadeOutMs",
) {
  follow(e, scroller, editor, (doc) => {
    const clip = draggable(doc, clipId)?.clip;
    if (!clip || !isSourced(clip)) return null;
    const other = field === "fadeInMs" ? clip.fadeOutMs : clip.fadeInMs;
    let ops: OpInput[] = [];
    return {
      move({ x, y }) {
        const at = timeAt(scroller, x);
        const length = field === "fadeInMs" ? at - clip.startMs : clipEnd(clip) - at;
        const value = Math.round(Math.max(0, Math.min(length, clip.durationMs - other)));
        ops = [{ type: "clip.update", clipId, patch: { [field]: value } }];
        editor.getState().preview(ops);
        view.setState({ hint: { text: `Fade ${(value / 1000).toFixed(2)} s`, x, y, warn: false } });
      },
      end(at) {
        editor.getState().preview(null);
        if (at) editor.getState().commit("Change fade", ops);
      },
      cancel: () => editor.getState().preview(null),
    };
  });
}

const TOP_DB = 12;
const BOTTOM_DB = -60;
/** Height of the volume line: 0 at the top, 1 at the bottom. Finer where it matters, near 0 dB. */
export const gainToY = (db: number) =>
  1 - ((Math.min(TOP_DB, db) - BOTTOM_DB) / (TOP_DB - BOTTOM_DB)) ** 2;
export const yToGain = (y: number) =>
  Math.sqrt(1 - Math.max(0, Math.min(1, y))) * (TOP_DB - BOTTOM_DB) + BOTTOM_DB;

function dragGain(e: PointerEvent, editor: Editor, scroller: HTMLElement, clipId: string) {
  editor.getState().select([clipId]);
  const height = (e.target as HTMLElement).closest("[data-clip]")!.getBoundingClientRect().height;
  follow(e, scroller, editor, (doc) => {
    const clip = draggable(doc, clipId)?.clip;
    if (!clip || !isSourced(clip)) return null;
    const from = gainToY(clip.gainDb);
    let ops: OpInput[] = [];
    return {
      scrolls: false,
      move({ x, y }) {
        const db = yToGain(from + (y - e.clientY) / height);
        const gainDb = Math.abs(db) < 0.8 ? 0 : Math.round(db * 10) / 10;
        ops = [{ type: "clip.update", clipId, patch: { gainDb } }];
        editor.getState().preview(ops);
        view.setState({
          hint: { text: `${gainDb > 0 ? "+" : ""}${gainDb.toFixed(1)} dB`, x, y, warn: false },
        });
      },
      end(at) {
        editor.getState().preview(null);
        if (at) editor.getState().commit("Change volume", ops);
      },
      cancel: () => editor.getState().preview(null),
    };
  });
}

function scrub(e: PointerEvent, editor: Editor, scroller: HTMLElement) {
  const { seek, pause } = playback.getState();
  pause();
  follow(e, scroller, editor, (doc) => {
    const snap = createSnapper(doc, new Set(), null);
    const go = (x: number) => {
      const wanted = Math.max(0, timeAt(scroller, x));
      const { lineMs } = snap([wanted], view.getState().pxPerMs, e.shiftKey);
      seek(lineMs ?? snapToFrame(wanted, doc.canvas));
    };
    // Pressing already goes there. When the project changes mid-drag, the next move does.
    if (!view.getState().dragging) go(e.clientX);
    return { move: ({ x }) => go(x), end() {}, cancel() {} };
  });
}

function dragMarker(e: PointerEvent, editor: Editor, scroller: HTMLElement, id: string) {
  const grabbedAt = timeAt(scroller, e.clientX);
  follow(e, scroller, editor, (doc) => {
    const marker = doc.markers.find((m) => m.id === id);
    if (!marker) return null;
    const rest = doc.markers.filter((m) => m.id !== id);
    const snap = createSnapper({ ...doc, markers: rest }, new Set(), playback.getState().timeMs);
    let ops: OpInput[] = [];
    return {
      move({ x, alt }) {
        const { pxPerMs, snapping } = view.getState();
        const wanted = Math.max(0, marker.atMs + timeAt(scroller, x) - grabbedAt);
        const { lineMs } = snap([wanted], pxPerMs, snapping !== alt);
        const atMs = lineMs ?? snapToFrame(wanted, doc.canvas);
        ops = [{ type: "markers.set", markers: [...rest, { ...marker, atMs }] }];
        editor.getState().preview(ops);
        view.setState({ snapMs: lineMs });
      },
      end(at) {
        editor.getState().preview(null);
        if (at) editor.getState().commit("Move marker", ops);
        else playback.getState().seek(marker.atMs);
      },
      cancel: () => editor.getState().preview(null),
    };
  });
}

function drawMarquee(e: PointerEvent, editor: Editor, scroller: HTMLElement) {
  const { selection, select } = editor.getState();
  const adds = e.shiftKey || e.ctrlKey || e.metaKey;
  const kept = adds ? selection : [];
  const from = { t: timeAt(scroller, e.clientX), y: contentY(scroller, e.clientY) };
  follow(e, scroller, editor, (doc) => {
    const rows = rowTops(doc);
    return {
      move({ x, y }) {
        const to = { t: timeAt(scroller, x), y: contentY(scroller, y) };
        const [t1, t2] = [Math.min(from.t, to.t), Math.max(from.t, to.t)];
        const [y1, y2] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
        const caught = rows
          .filter((r) => !r.track.locked && r.top < y2 && r.bottom > y1)
          .flatMap((r) => r.track.clips.filter((c) => overlaps(t1, t2, c.startMs, clipEnd(c))))
          .map((c) => c.id);
        const next = [...new Set([...kept, ...caught])];
        const now = editor.getState().selection;
        if (next.length !== now.length || next.some((id, i) => id !== now[i])) select(next);
        const { pxPerMs } = view.getState();
        const left = Math.max(0, t1 * pxPerMs);
        view.setState({
          marquee: { left, top: y1, width: t2 * pxPerMs - left, height: y2 - y1 },
        });
      },
      end(at) {
        if (at || adds) return;
        select([]);
        playback.getState().seek(snapToFrame(from.t, doc.canvas));
      },
      cancel: () => select(selection),
    };
  });
}
