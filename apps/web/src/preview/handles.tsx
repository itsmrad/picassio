import {
  type CaptionStyle,
  type ClipOf,
  findClip,
  isTall,
  type OpInput,
  type ProjectDoc,
  SAFE,
} from "@picassio/core";
import { animated, type ClipBox, clipBox } from "@picassio/render";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { lastFrameMs } from "./player.ts";
import {
  clipsAt,
  contains,
  type Guide,
  isPlaced,
  type PlacedClip,
  placeOp,
  shortestTurn,
  snapAngle,
  snapBox,
  type TextClip,
} from "./stage.ts";
import { TextEditor } from "./text-editor.tsx";

/** Pixels on screen. */
const SNAP_PX = 6;
const START_PX = 3;

const measuring = new OffscreenCanvas(1, 1).getContext("2d")!;

type Part = "move" | "scale" | "rotate";

/** Lies over the picture: click to select, drag to move, corners to resize, the knob to turn. */
export function Handles({ scale, guides }: { scale: number; guides: boolean }) {
  const editor = useEditorStore();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const isViewer = useEditor((s) => s.role === "viewer");
  const playing = usePlayback((s) => s.playing);
  const timeMs = usePlayback((s) => (s.playing ? 0 : s.timeMs));
  const [lines, setLines] = useState<Guide[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  /** Gives up the drag that is going on. */
  const cancelDrag = useRef<(() => void) | null>(null);
  // Playing takes the handles away, and a drag cannot go on without them.
  useEffect(() => () => cancelDrag.current?.(), [playing]);
  const ms = Math.min(timeMs, lastFrameMs(doc));

  if (playing) return null;
  const showing = clipsAt(doc, ms);
  const chosen = showing.filter(({ clip }) => selection.includes(clip.id));
  const safe = guides && isTall(doc.canvas);
  const edited = editing ? showing.find(({ clip }) => clip.id === editing)?.clip : null;

  const pointer = (e: { clientX: number; clientY: number }) => {
    const box = area.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale };
  };
  const hit = (e: { clientX: number; clientY: number }) => {
    const { x, y } = pointer(e);
    return showing.find(({ clip }) => {
      const box = clipBox(measuring, doc, clip, ms);
      return box && contains(box, x, y, 4 / scale);
    });
  };

  /** Lets the arrow keys move a selected clip. */
  const focus = (id: string) =>
    area.current
      ?.querySelector<HTMLElement>(`[data-framed="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
  const take = (id: string) => {
    flushSync(() => editor.getState().select([id]));
    focus(id);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || editing || cancelDrag.current) return;
    const pressed = e.target as HTMLElement;
    const part = pressed.closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined;
    // A selected clip stays in hand even when another one lies over it.
    const { x, y } = pointer(e);
    const held = chosen.find(({ clip }) => {
      const box = clipBox(measuring, doc, clip, ms);
      return box && contains(box, x, y);
    });
    const target = part ? chosen[0] : (held ?? hit(e));
    if (!target) return editor.getState().select([]);
    const { clip, track } = target;
    if (e.shiftKey && !part) return editor.getState().select([clip.id], "toggle");
    e.preventDefault();
    if (selection.includes(clip.id)) focus(clip.id);
    else take(clip.id);
    if (track.locked || isViewer) return;
    const start = { doc, box: clipBox(measuring, doc, clip, ms)!, ms };
    const free = chosen.filter((c) => !c.track.locked);
    const ids = selection.includes(clip.id) ? free.map((c) => c.clip.id) : [clip.id];
    const drag =
      clip.type === "caption" ? captionDrag(start, clip, track.id) : placeDrag(start, ids, part);
    cancelDrag.current = follow(
      e.nativeEvent,
      scale,
      drag,
      {
        show(change) {
          setLines(change?.guides ?? []);
          if (change) editor.getState().preview(change.ops);
        },
        end(change) {
          cancelDrag.current = null;
          editor.getState().preview(null);
          setLines([]);
          if (change) editor.getState().commit(drag.label, change.ops);
        },
        click() {
          // On something already selected, a click goes to what lies on top.
          // The room for a finger cannot be seen, so a tap there is for what is under it.
          const unseen = "finger" in pressed.dataset;
          const top = (!part || unseen) && hit(e);
          if (top) take(top.clip.id);
          else if (unseen) editor.getState().select([]);
        },
      },
      pointer,
    );
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const { framed } = e.currentTarget.dataset;
    const at = chosen.find(({ clip }) => clip.id === framed);
    if (isViewer || !at || !isPlaced(at.clip) || at.track.locked || e.target !== e.currentTarget)
      return;
    if (e.key === "Enter" && at.clip.type === "text") {
      e.preventDefault();
      return setEditing(at.clip.id);
    }
    const step = e.shiftKey ? 10 : 1;
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[e.key];
    if (!by) return;
    e.preventDefault();
    const { width, height } = doc.canvas;
    const ops = chosen.flatMap(({ clip, track }) => {
      if (!isPlaced(clip) || track.locked) return [];
      const box = clipBox(measuring, doc, clip, ms)!;
      return placeOp(clip, { x: (box.x + by[0]!) / width, y: (box.y + by[1]!) / height }, ms);
    });
    editor.getState().commit("Move on the picture", ops);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clips can also be chosen in the timeline, and a chosen one has keys
    <div
      ref={area}
      data-testid="stage"
      className="absolute inset-0 touch-none"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        const top = hit(e)?.clip;
        if (top?.type === "text" && !isViewer) setEditing(top.id);
      }}
    >
      {lines.map(({ axis, at }) => (
        <i
          key={axis}
          data-testid="stage-guide"
          className={`pointer-events-none absolute bg-mark ${axis === "x" ? "inset-y-0 w-px" : "inset-x-0 h-px"}`}
          style={axis === "x" ? { left: at * scale } : { top: at * scale }}
        />
      ))}
      {edited?.type === "text" ? (
        <TextEditor
          key={edited.id}
          clip={edited as TextClip}
          box={clipBox(measuring, doc, edited, ms)!}
          canvas={doc.canvas}
          scale={scale}
          onDone={() => setEditing(null)}
        />
      ) : (
        chosen.map(({ clip, track }) => (
          <Frame
            key={clip.id}
            id={clip.id}
            box={clipBox(measuring, doc, clip, ms)!}
            scale={scale}
            label={`${clip.name || (clip.type === "text" ? clip.text : "Clip")} on the picture.${isPlaced(clip) && !track.locked && !isViewer ? " Arrow keys move it." : ""}`}
            handles={chosen.length === 1 && isPlaced(clip) && !track.locked && !isViewer}
            onKeyDown={onKeyDown}
          />
        ))
      )}
      {safe && <SafeArea />}
    </div>
  );
}

const CORNERS = [
  ["left", "top", "cursor-nwse-resize"],
  ["right", "top", "cursor-nesw-resize"],
  ["left", "bottom", "cursor-nesw-resize"],
  ["right", "bottom", "cursor-nwse-resize"],
] as const;
/** Pixels on screen. */
const CORNER_PX = 12;
/** On anything smaller, corners go around it, so that there is something left to hold. */
const SMALL_PX = 36;
/** A fingertip takes this much around a corner or the knob. */
const FINGER_PX = 44;

function Frame(props: {
  id: string;
  box: ClipBox;
  scale: number;
  label: string;
  handles: boolean;
  onKeyDown(e: React.KeyboardEvent<HTMLElement>): void;
}) {
  const { box, scale, handles } = props;
  const small = Math.min(box.width, box.height) * scale < SMALL_PX;
  const out = small ? 2 - CORNER_PX : -CORNER_PX / 2;
  // Room for a finger on two corners and between them. Without it, corners take presses outside only.
  const roomy = Math.min(box.width, box.height) * scale >= 3 * FINGER_PX;
  const BORDER_PX = 1;
  const reach = (CORNER_PX - FINGER_PX) / (roomy ? 2 : 1) - BORDER_PX;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a button cannot hold the handles
    <div
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move the clip
      tabIndex={0}
      aria-label={props.label}
      data-testid="stage-frame"
      data-framed={props.id}
      onKeyDown={props.onKeyDown}
      className="absolute cursor-move border border-mark"
      style={{
        left: (box.x - box.width / 2) * scale,
        top: (box.y - box.height / 2) * scale,
        width: box.width * scale,
        height: box.height * scale,
        rotate: `${box.rotation}deg`,
      }}
    >
      {handles && (
        <>
          {CORNERS.map(([x, y, cursor]) => (
            <i
              key={x + y}
              data-part="scale"
              className={`absolute rounded-full border border-[#0006] bg-[#fff] ${cursor}`}
              style={{ width: CORNER_PX, height: CORNER_PX, [x]: out, [y]: out }}
            >
              <i
                data-finger
                className="absolute hidden size-11 touch:block"
                style={{ [x]: reach, [y]: reach }}
              />
            </i>
          ))}
          <i
            data-part="rotate"
            className="-translate-x-1/2 absolute -bottom-7 left-1/2 size-3.5 cursor-grab rounded-full border border-[#0006] bg-[#fff]"
          >
            <i
              data-finger
              className="-translate-1/2 absolute top-1/2 left-1/2 hidden size-11 touch:block"
            />
          </i>
        </>
      )}
    </div>
  );
}

const SafeArea = () => (
  <div
    aria-hidden
    className="pointer-events-none absolute border border-[#ffffffb3] border-dashed shadow-[0_0_0_1px_rgb(0_0_0/0.35)]"
    style={{
      left: `${SAFE.left * 100}%`,
      top: `${SAFE.top * 100}%`,
      right: `${(1 - SAFE.right) * 100}%`,
      bottom: `${(1 - SAFE.bottom) * 100}%`,
    }}
  />
);

// Dragging ----------------------------------------------------------------------------------------

interface Start {
  doc: ProjectDoc;
  box: ClipBox;
  ms: number;
}
interface At {
  x: number;
  y: number;
  from: { x: number; y: number };
  /** Project pixels that count as close. */
  reach: number;
  alt: boolean;
  shift: boolean;
}
interface Change {
  ops: OpInput[];
  guides: Guide[];
}
interface Drag {
  label: string;
  change(at: At): Change;
}

function placeDrag(start: Start, ids: string[], part: Part | undefined): Drag {
  const { doc, box, ms } = start;
  const { canvas } = doc;
  const clips = ids
    .map((id) => findClip(doc, id)!.clip)
    .filter((clip): clip is PlacedClip => isPlaced(clip));
  const [first] = clips;
  const localMs = first ? ms - first.startMs + first.offsetMs : 0;

  if (part === "scale" && first) {
    const size = animated(first.transform, "scale", localMs);
    return {
      label: "Resize",
      change({ x, y, from }) {
        const grown = Math.hypot(x - box.x, y - box.y) / Math.hypot(from.x - box.x, from.y - box.y);
        const scale = Math.min(20, Math.max(0.01, Math.round(size * grown * 1000) / 1000));
        return { ops: [placeOp(first, { scale }, ms)], guides: [] };
      },
    };
  }
  if (part === "rotate" && first) {
    const angle = (p: { x: number; y: number }) =>
      (Math.atan2(p.y - box.y, p.x - box.x) * 180) / Math.PI;
    return {
      label: "Turn",
      change({ x, y, from, shift, alt }) {
        const turned = box.rotation + angle({ x, y }) - angle(from);
        const near = shortestTurn(turned);
        const rotation = alt ? Math.round(near * 10) / 10 : snapAngle(near, shift);
        return { ops: [placeOp(first, { rotation }, ms)], guides: [] };
      },
    };
  }
  return {
    label: "Move on the picture",
    change({ x, y, from, reach, alt, shift }) {
      let [dx, dy] = [x - from.x, y - from.y];
      if (shift) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
      const moved = { ...box, x: box.x + dx, y: box.y + dy };
      const snap = alt
        ? { dx: 0, dy: 0, guides: [] }
        : snapBox(moved, canvas, reach, isTall(canvas));
      return {
        guides: snap.guides,
        ops: clips.map((clip) => {
          const own = clipBox(measuring, doc, clip, ms)!;
          const to = {
            x: Math.min(3, Math.max(-2, (own.x + dx + snap.dx) / canvas.width)),
            y: Math.min(3, Math.max(-2, (own.y + dy + snap.dy) / canvas.height)),
          };
          return placeOp(clip, to, ms);
        }),
      };
    },
  };
}

/** Captions share one height, so dragging one moves them all. One with a height of its own moves alone. */
function captionDrag(
  { doc, box }: Start,
  { id, y: own }: ClipOf<"caption">,
  trackId: string,
): Drag {
  const { canvas } = doc;
  const track = doc.tracks.find((t) => t.id === trackId)!;
  return {
    label: "Move captions",
    change({ y, from, reach, alt }) {
      const moved = { ...box, y: box.y + y - from.y };
      const snap = alt ? { dy: 0, guides: [] } : snapBox(moved, canvas, reach, isTall(canvas));
      const place = Math.min(1, Math.max(0, (moved.y + snap.dy) / canvas.height));
      const style = { ...track.captionStyle, y: place } as CaptionStyle;
      return {
        ops: [
          own === undefined
            ? { type: "track.update", trackId, patch: { captionStyle: style } }
            : { type: "clip.update", clipId: id, patch: { y: place } },
        ],
        guides: snap.guides.filter((g) => g.axis === "y"),
      };
    },
  };
}

/** Returns what gives the drag up. */
function follow(
  start: PointerEvent,
  scale: number,
  drag: Drag,
  on: {
    show(change: Change | null): void;
    /** `change` is null when nothing is to be kept. */
    end(change: Change | null): void;
    /** The pointer did not really move. */
    click(): void;
  },
  pointer: (e: PointerEvent) => { x: number; y: number },
) {
  const from = pointer(start);
  let last: PointerEvent | null = null;
  let frame = 0;
  let change: Change | null = null;
  const step = () => {
    frame = 0;
    if (!last) return;
    const { altKey: alt, shiftKey: shift } = last;
    change = drag.change({ ...pointer(last), from, reach: SNAP_PX / scale, alt, shift });
    on.show(change);
  };
  const onMove = (e: PointerEvent) => {
    if (!last && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < START_PX)
      return;
    last = e;
    frame ||= requestAnimationFrame(step);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
  };
  const onUp = () => {
    stop();
    if (last) step();
    on.end(change);
    if (!last) on.click();
  };
  const onCancel = () => {
    stop();
    on.end(null);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
  return onCancel;
}
