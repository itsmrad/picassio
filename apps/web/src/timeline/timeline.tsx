import { type ProjectDoc, projectDurationMs, snapToFrame } from "@picassio/core";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStuckFiles } from "../dock/import.ts";
import { smartActions } from "../dock/smart.ts";
import { useUploads } from "../dock/uploads.ts";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { useOptions } from "../preview/options.ts";
import { ContextMenu } from "../ui/context-menu.tsx";
import { loadEarly } from "../ui/part.tsx";
import { useActions, useFinder } from "../ui/shortcuts.ts";
import { timelineActions, trackActions, watchingActions } from "./actions.ts";
import { clipMenu } from "./clip-menu.ts";
import { Comments } from "./comments.tsx";
import { cancelDrag, rowAt, rowTops, startDrag, timeAt } from "./drag.ts";
import { useDrop } from "./drop.ts";
import { AddTrack, TrackHeader, TrackSettings } from "./header.tsx";
import { endKeyMode, gridKey, keepFocus, menuCloses, menuOpens } from "./keys.ts";
import { Lane } from "./lane.tsx";
import { Markers } from "./markers.tsx";
import { Ruler } from "./ruler.tsx";
import "./timeline.css";
import { Toolbar } from "./toolbar.tsx";
import {
  contentWidth,
  endZoom,
  headerPx,
  MARKERS_PX,
  NOT_PHONE,
  ROW_GAP_PX,
  RULER_PX,
  rowHeight,
  rowsOf,
  TOP_PX,
  timecode,
  useView,
  view,
  zoomTo,
  zoomToFit,
} from "./view.ts";

/** Clips are drawn for this many screens at a time, so most scrolling draws nothing new. */
const SCREENS_BEFORE = 1;
const SCREENS_AFTER = 1.5;

/** Where to draw, in steps of half a screen. */
function useNearby() {
  const step = useView((s) => Math.floor(s.scrollLeft / (s.width / 2)));
  const width = useView((s) => s.width);
  const pxPerMs = useView((s) => s.pxPerMs);
  // Each step of a zoom changes every clip there is, so then only what can be seen is kept.
  const zooming = useView((s) => s.zooming);
  const left = (step * width) / 2;
  return {
    fromMs: Math.max(0, left - (zooming ? 0 : width * SCREENS_BEFORE)) / pxPerMs,
    toMs: (left + width * (zooming ? 1.5 : 1 + SCREENS_AFTER)) / pxPerMs,
  };
}

export function Timeline() {
  const editor = useEditorStore();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const selected = useMemo(() => new Set(selection), [selection]);
  const pxPerMs = useView((s) => s.pxPerMs);
  const viewWidth = useView((s) => s.width);
  const phone = useView((s) => s.phone);
  const headerWidth = useView(headerPx);
  const { fromMs, toMs } = useNearby();
  const scroller = useRef<HTMLDivElement>(null);
  const carrying = useView((s) => s.lifted !== null);
  const expecting = useView((s) => s.arriving.length > 0);
  const grid = useRef<HTMLDivElement>(null);
  const [said, announce] = useState("");
  const clickedTrack = useRef<string>(undefined);
  const rows = rowsOf(doc);
  const duration = projectDurationMs(doc);
  const width = contentWidth(duration, pxPerMs, viewWidth);
  const drop = useDrop(scroller);
  const { fps } = doc.canvas;
  const isViewer = useEditor((s) => s.role === "viewer");
  useActions(
    useMemo(
      () => (isViewer ? watchingActions(editor) : Object.values(timelineActions(editor)).flat()),
      [editor, isViewer],
    ),
  );
  useActions(useMemo(() => (isViewer ? [] : smartActions(editor)), [editor, isViewer]));
  useFinder(
    () =>
      doc.markers.map(({ name, atMs }) => ({
        label: name,
        group: "Go to a marker",
        detail: timecode(atMs, fps),
        run: () => playback.getState().seek(atMs),
      })),
    doc.markers,
  );
  useFinder(
    () => (isViewer ? [] : rows.flatMap((track) => Object.values(trackActions(editor, track)))),
    doc.tracks,
  );

  const seen = useSize(scroller, rows.length);
  useZoomAndScroll(scroller);
  useFollow(scroller);
  useEffect(() => cancelDrag, []);
  useEffect(() => loadEarly(TrackSettings), []);

  // The first look at a project shows all of it.
  const hasClips = duration > 0;
  useEffect(() => {
    if (hasClips && seen) zoomToFit(editor.getState().doc);
  }, [editor, hasClips, seen]);

  const focusClip = useCallback((id: string) => {
    flushSync(() => view.setState({ focused: id }));
    const clip = scroller.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(id)}"]`);
    clip?.focus();
    clip?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  useEffect(() => keepFocus(editor, grid.current!, focusClip), [editor, focusClip]);

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    // Focus stays with the timeline, not with whatever was used before, so keys keep working.
    if (document.activeElement instanceof HTMLElement && !target.closest("button, input")) {
      document.activeElement.blur();
    }
    startDrag(e.nativeEvent, pressedOn(e), editor, scroller.current!);
  };
  // A press never takes focus, so keys go on working on the whole timeline and not on one clip.
  const onMouseDown = (e: React.MouseEvent) => {
    const onScrollbar = e.target === scroller.current;
    if (!onScrollbar && !(e.target as HTMLElement).closest("button, input")) e.preventDefault();
  };
  const onContextMenu = (e: React.MouseEvent) => {
    menuOpens();
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-clip]")?.dataset.clip;
    if (id) {
      if (!selected.has(id)) editor.getState().select([id]);
      return;
    }
    // Like a click on an empty place, so that "Paste" and "Add marker" go where the menu was opened.
    editor.getState().select([]);
    const element = scroller.current!;
    const y = e.clientY - element.getBoundingClientRect().top - TOP_PX + element.scrollTop;
    clickedTrack.current = rowAt(rowTops(doc), y)?.track.id;
    if ((e.target as HTMLElement).dataset.part !== "lane") return;
    playback.getState().seek(snapToFrame(Math.max(0, timeAt(element, e.clientX)), doc.canvas));
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-bg-1">
      <Toolbar />
      <ContextMenu
        disabled={isViewer}
        items={() => clipMenu(editor, clickedTrack.current)}
        onOpenChange={(open) => !open && menuCloses()}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: everything done here with a pointer also has a key or a menu entry */}
        <div
          ref={scroller}
          className="relative min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto bg-bg-0 [scrollbar-color:var(--bg-3)_transparent] [scrollbar-width:thin]"
          // A clip that takes the focus must not end up under the names or the ruler.
          style={{ scrollPadding: `${TOP_PX}px 0 0 ${headerWidth}px` }}
          onPointerDown={onPointerDown}
          onMouseDown={onMouseDown}
          onContextMenu={onContextMenu}
          onScroll={(e) => {
            // Safari keeps whole pixels only. Over many small steps of a zoom, the loss would add up.
            const { scrollLeft: whole } = e.currentTarget;
            const { scrollLeft: exact } = view.getState();
            const rounded = Number.isInteger(whole) && Math.abs(whole - exact) < 1;
            const scrollLeft = rounded ? exact : whole;
            view.setState({ scrollLeft, moreBelow: countBelow(e.currentTarget, doc) });
          }}
          {...(isViewer ? {} : drop)}
        >
          <div className="relative min-h-full" style={{ width: width + headerWidth }}>
            {/* Behind the tracks, so that a press between or below them is one on an empty place. */}
            <div
              data-part="lane"
              className="absolute inset-y-0 right-0"
              style={{ left: headerWidth }}
            />
            <div
              className="sticky top-0 z-30 flex bg-bg-1 max-sm:z-40"
              style={{ height: RULER_PX }}
            >
              <div className="sticky left-0 z-10 bg-bg-1" style={{ width: headerWidth }}>
                <AddTrack />
              </div>
              <div
                className="sticky overflow-hidden"
                style={{ left: headerWidth, width: viewWidth, height: RULER_PX }}
              >
                <Ruler />
                <LoopRange />
              </div>
              {/* Starts a little to the left, so the playhead is whole at the very beginning. */}
              <div
                className="pointer-events-none sticky z-20 overflow-hidden"
                style={{
                  left: headerWidth - HEAD_PX,
                  width: viewWidth + HEAD_PX,
                  marginLeft: -viewWidth - HEAD_PX,
                }}
              >
                <Playhead head />
              </div>
            </div>
            <div
              className="sticky z-30 flex bg-bg-0"
              style={{ top: RULER_PX, height: MARKERS_PX + ROW_GAP_PX }}
            >
              <div
                className="sticky left-0 z-20 bg-bg-1 pl-3 text-sm text-text-2 leading-6"
                style={{ width: headerWidth }}
              >
                Markers
              </div>
              {/* The ruler is lower than a fingertip, so on a phone this row moves the playhead too. */}
              <div className="relative flex-1" data-part={phone ? "ruler" : "lane"}>
                <Markers endMs={duration} />
                <Comments />
              </div>
            </div>

            {/* biome-ignore lint/a11y/useSemanticElements: rows of clips placed by time, not a table */}
            <div
              ref={grid}
              role="grid"
              aria-label="Tracks"
              aria-description={
                isViewer
                  ? "Arrow keys go from clip to clip."
                  : "Arrow keys go from clip to clip. Space selects, G moves, T trims, Shift+F10 opens the menu."
              }
              aria-multiselectable
              tabIndex={0}
              className={`-outline-offset-2 ${carrying ? "making-room" : ""}`}
              onFocus={(e) => {
                if (e.target !== e.currentTarget)
                  return view.setState({ focused: clipAt(e.target) });
                const first = selection[0] ?? rows.find((t) => t.clips.length)?.clips[0]?.id;
                if (first) focusClip(first);
              }}
              onKeyDown={(e) => {
                gridKey(e.nativeEvent, editor, focusClip, announce);
                if (e.key === "Tab" && e.shiftKey && !e.defaultPrevented) skipOnce(e.currentTarget);
              }}
              onBlur={(e) => {
                endKeyMode();
                // Its menu gives the focus back, so the clip has to stay drawn.
                if (e.relatedTarget?.closest("[role=menu]")) return;
                // When the whole window loses focus, the clip is still the active element.
                view.setState({ focused: clipAt(e.relatedTarget ?? document.activeElement) });
              }}
            >
              {rows.map((track) => (
                // biome-ignore lint/a11y/useSemanticElements: see the grid
                <div
                  key={track.id}
                  role="row"
                  data-track={track.id}
                  tabIndex={-1}
                  aria-label={track.name}
                  className="flex"
                  style={{
                    height: rowHeight(track),
                    marginBottom: ROW_GAP_PX,
                    scrollMarginTop: TOP_PX,
                  }}
                >
                  {/* biome-ignore lint/a11y/useSemanticElements: see the grid */}
                  <div
                    role="rowheader"
                    tabIndex={-1}
                    className="sticky left-0 z-20 shrink-0"
                    style={{ width: headerWidth }}
                  >
                    <TrackHeader track={track} />
                  </div>
                  <div
                    data-part="lane"
                    className={`relative flex-1 bg-bg-1 ${track.hidden ? "opacity-45" : ""}`}
                  >
                    <Lane
                      track={track}
                      assets={doc.assets}
                      height={rowHeight(track)}
                      fps={fps}
                      pxPerMs={pxPerMs}
                      fromMs={fromMs}
                      toMs={toMs}
                      selected={selected}
                    />
                    {!hasClips && !expecting && track.role === "main" && (
                      <p
                        className="pointer-events-none sticky grid h-full place-items-center text-text-2"
                        style={{ left: headerWidth, width: viewWidth }}
                      >
                        {isViewer
                          ? "Nothing is here yet."
                          : phone
                            ? "Add media from the library."
                            : "Drag media here, then ask for changes in the chat."}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <Overlays fps={fps} />
            <ArrivingFiles doc={doc} />
          </div>
        </div>
      </ContextMenu>
      <MoreBelow scroller={scroller} />
      <Hint />
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  );
}

const clipAt = (target: EventTarget | null) =>
  (target instanceof HTMLElement && target.dataset.clip) || null;

/** Handles are left out during a zoom, so a press then ends it and looks again at what is there. */
function pressedOn(e: React.PointerEvent): Element {
  const target = e.target as Element;
  if (!view.getState().zooming) return target;
  flushSync(endZoom);
  const there = document.elementsFromPoint(e.clientX, e.clientY);
  // The button on a cut missed this press, but the edges under it need not.
  return there.find((element) => !element.closest("[data-cut]")) ?? target;
}

/** The grid passes focus on to a clip. Going backwards from there it must not get in the way. */
function skipOnce(grid: HTMLElement) {
  grid.tabIndex = -1;
  const restore = () => {
    grid.tabIndex = 0;
  };
  grid.addEventListener("focusout", restore, { once: true });
}

/** Below this the button that says how many there are would cover the ruler or the toolbar. */
const LEAST_ROOM_PX = TOP_PX + 32;
const countBelow = (element: HTMLElement, doc: ProjectDoc) => {
  if (element.clientHeight < LEAST_ROOM_PX) return 0;
  const end = element.scrollTop + element.clientHeight - TOP_PX;
  return rowTops(doc).filter((row) => (row.top + row.bottom) / 2 > end).length;
};

function MoreBelow({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const count = useView((s) => s.moreBelow);
  if (!count) return null;
  return (
    <button
      type="button"
      className="-translate-x-1/2 absolute bottom-2 left-1/2 z-40 flex h-6 max-sm:h-11 items-center gap-1 rounded-control bg-bg-3 px-2 text-sm text-text-1 shadow-lg"
      onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight })}
    >
      {count} more {count === 1 ? "track" : "tracks"}
      <ChevronDown aria-hidden className="size-3" />
    </button>
  );
}

/** The width of the lanes follows the panel. Returns whether it was ever on screen. */
function useSize(scroller: React.RefObject<HTMLDivElement | null>, rows: number) {
  const editor = useEditorStore();
  const [seen, setSeen] = useState(false);
  useLayoutEffect(() => {
    const element = scroller.current!;
    const measure = () => {
      // Behind another tab on a phone.
      if (!element.clientWidth) return;
      setSeen(true);
      view.setState({ phone: !matchMedia(NOT_PHONE).matches });
      view.setState({
        width: Math.max(100, element.clientWidth - headerPx()),
        moreBelow: countBelow(element, editor.getState().doc),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [editor, scroller, rows]);
  return seen;
}

function useZoomAndScroll(scroller: React.RefObject<HTMLDivElement | null>) {
  const editor = useEditorStore();
  const pxPerMs = useView((s) => s.pxPerMs);
  // Zooming asks for a scroll position that only exists once the content has its new width.
  useLayoutEffect(() => {
    scroller.current!.scrollLeft = view.getState().scrollLeft;
  }, [scroller, pxPerMs]);

  useEffect(() => {
    const element = scroller.current!;
    let factor = 1;
    let frame = 0;
    const zoomBy = (by: number, clientX: number) => {
      factor *= by;
      const at = clientX - element.getBoundingClientRect().left - headerPx();
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        zoomTo(editor.getState().doc, view.getState().pxPerMs * factor, Math.max(0, at));
        factor = 1;
      });
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        view.setState({ following: false });
        const onlySideways = element.scrollHeight <= element.clientHeight;
        if (onlySideways && !e.deltaX && !e.shiftKey) element.scrollLeft += e.deltaY;
        return;
      }
      e.preventDefault();
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      zoomBy(Math.exp(Math.max(-100, Math.min(100, -e.deltaY * lines)) * 0.004), e.clientX);
    };
    let apart = 0;
    let twoFingers = false;
    const countFingers = (e: TouchEvent) => {
      twoFingers = e.touches.length > 1;
    };
    const onFingers = (e: TouchEvent) => {
      countFingers(e);
      const [a, b] = e.touches;
      if (!a || !b) return;
      if (e.cancelable) e.preventDefault();
      // Less than this and the two fingers are as good as one, so the zoom would jump.
      const now = Math.max(20, Math.abs(a.clientX - b.clientX));
      if (e.type === "touchstart") cancelDrag();
      else zoomBy(now / apart, (a.clientX + b.clientX) / 2);
      apart = now;
    };
    // Safari reports a pinch on a trackpad as a gesture. Other browsers send a wheel with Ctrl.
    // On a touch screen Safari sends the gesture as well as the touches, which already zoom.
    let pinched = 1;
    const onPinch = (e: Event) => {
      e.preventDefault();
      const { scale, clientX } = e as MouseEvent & { scale: number };
      if (e.type === "gesturechange" && !twoFingers) zoomBy(scale / pinched, clientX);
      pinched = scale;
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("touchstart", onFingers, { passive: false });
    element.addEventListener("touchmove", onFingers, { passive: false });
    element.addEventListener("touchend", countFingers);
    element.addEventListener("touchcancel", countFingers);
    element.addEventListener("gesturestart", onPinch);
    element.addEventListener("gesturechange", onPinch);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onFingers);
      element.removeEventListener("touchmove", onFingers);
      element.removeEventListener("touchend", countFingers);
      element.removeEventListener("touchcancel", countFingers);
      element.removeEventListener("gesturestart", onPinch);
      element.removeEventListener("gesturechange", onPinch);
    };
  }, [editor, scroller]);
}

/** Turns the page when the playhead nears the right edge, and brings it back into view after a jump. */
function useFollow(scroller: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const started = playback.subscribe(
      (s) => s.playing,
      (playing) => playing && view.setState({ following: true }),
    );
    const element = scroller.current!;
    let missed = false;
    const follow = () => {
      // Behind another tab on a phone, where nothing can be scrolled.
      missed = !element.clientWidth;
      const { pxPerMs, scrollLeft, width, following, dragging } = view.getState();
      const { playing, timeMs } = playback.getState();
      if (missed || dragging || (playing && !following)) return;
      const x = timeMs * pxPerMs - scrollLeft;
      if (x < 0 || x > width * (playing ? 0.9 : 1)) {
        element.scrollLeft = timeMs * pxPerMs - width * 0.1;
      }
    };
    const moved = playback.subscribe((s) => s.timeMs, follow);
    const shown = new ResizeObserver(() => missed && follow());
    shown.observe(element);
    return () => {
      started();
      moved();
      shown.disconnect();
    };
  }, [scroller]);
}

/** The part that plays again and again. */
function LoopRange() {
  const range = useOptions((s) => s.range);
  const pxPerMs = useView((s) => s.pxPerMs);
  const scrollLeft = useView((s) => s.scrollLeft);
  if (!range) return null;
  return (
    <div
      data-testid="loop-range"
      className="pointer-events-none absolute bottom-0 h-1 bg-mark"
      style={{
        left: range.startMs * pxPerMs - scrollLeft,
        width: (range.endMs - range.startMs) * pxPerMs,
      }}
    />
  );
}

/** Half the width of the playhead's handle. */
const HEAD_PX = 6;

/** Moves without React: its position changes on every frame while playing. */
function Playhead({ head = false }: { head?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = () => {
      const { pxPerMs, scrollLeft } = view.getState();
      const x = playback.getState().timeMs * pxPerMs - (head ? scrollLeft : 0);
      ref.current!.style.transform = `translateX(${x}px)`;
    };
    place();
    const stops = [
      playback.subscribe((s) => s.timeMs, place),
      view.subscribe((s) => s.pxPerMs, place),
      ...(head ? [view.subscribe((s) => s.scrollLeft, place)] : []),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [head]);
  return head ? (
    <div
      ref={ref}
      className="absolute top-1 left-0 h-[15px] w-[13px] bg-(--playhead) [clip-path:polygon(0_0,100%_0,100%_62%,50%_100%,0_62%)]"
    />
  ) : (
    <div
      ref={ref}
      data-testid="playhead"
      className="pointer-events-none absolute inset-y-0 left-0 z-10 w-px bg-(--playhead) shadow-[0_0_0_1px_var(--playhead-case)]"
    />
  );
}

/** Everything drawn over the lanes. */
function Overlays({ fps }: { fps: number }) {
  const pxPerMs = useView((s) => s.pxPerMs);
  const snapMs = useView((s) => s.snapMs);
  const marquee = useView((s) => s.marquee);
  const newTrack = useView((s) => s.newTrack);
  return (
    <div
      className="pointer-events-none absolute right-0 bottom-0"
      style={{ left: headerPx(), top: TOP_PX }}
    >
      <Playhead />
      {snapMs !== null && (
        <div
          data-testid="snap-line"
          className="absolute inset-y-0 z-10 w-px bg-mark"
          style={{ left: snapMs * pxPerMs }}
        >
          <span className="absolute top-0 left-1 rounded-clip bg-mark-fill px-1 text-on-mark text-xs">
            {timecode(snapMs, fps)}
          </span>
        </div>
      )}
      {marquee && <div className="absolute z-10 border border-mark bg-mark/10" style={marquee} />}
      {newTrack && (
        <div
          className={`absolute inset-x-0 z-10 h-0.5 bg-mark-fill ${newTrack === "above" ? "top-0" : "bottom-0"}`}
        />
      )}
    </div>
  );
}

/** Files on their way, where they were dropped. */
function ArrivingFiles({ doc }: { doc: ProjectDoc }) {
  const arriving = useView((s) => s.arriving);
  const pxPerMs = useView((s) => s.pxPerMs);
  const uploads = useUploads((s) => s.uploads);
  const stuck = useStuckFiles((s) => !!s.text);
  if (!arriving.length) return null;
  const rows = rowTops(doc);
  return arriving.map(({ assetId, name, trackId, ms }, i) => {
    const row = rows.find((r) => r.track.id === trackId) ?? rows.at(-1);
    if (!row) return null;
    const before = arriving.slice(0, i).filter((a) => a.trackId === trackId && a.ms === ms).length;
    const upload = uploads[assetId];
    const share = upload ? Math.floor((100 * upload.sentBytes) / upload.totalBytes) : 100;
    const status = !upload
      ? stuck
        ? "Stuck. See the library."
        : "Preparing"
      : upload.state === "failed"
        ? "Stopped. See the library."
        : upload.state === "offline"
          ? `Offline, at ${share}%`
          : `Uploading, ${share}%`;
    return (
      <div
        key={assetId}
        data-testid="arriving"
        title={name}
        className="pointer-events-none absolute z-10 flex flex-col justify-center overflow-hidden rounded-clip border border-mark border-dashed bg-bg-2/90 px-2 text-xs leading-tight"
        style={{
          left: headerPx() + ms * pxPerMs + before * (ARRIVING_PX + 2),
          top: TOP_PX + row.top,
          width: ARRIVING_PX,
          height: row.bottom - row.top,
        }}
      >
        <span className="truncate">{name}</span>
        <span className="truncate text-text-2">{status}</span>
      </div>
    );
  });
}
const ARRIVING_PX = 150;

function Hint() {
  const hint = useView((s) => s.hint);
  if (!hint) return null;
  return (
    <div
      className={`pointer-events-none fixed z-50 whitespace-pre rounded-control px-2 py-1 text-sm shadow-lg ${hint.warn ? "bg-danger text-on-mark" : "bg-bg-3 text-text-1"}`}
      style={{ left: hint.x + 14, top: hint.y - 34 }}
    >
      {hint.text}
    </div>
  );
}
