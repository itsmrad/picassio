import { type ProjectDoc, projectDurationMs, type Track } from "@picassio/core";
import { createStore, useStore } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

export interface Arriving {
  assetId: string;
  name: string;
  trackId: string;
  ms: number;
}

/** How the timeline is being looked at, and what is being dragged on it. Nothing here is saved. */
export interface ViewState {
  pxPerMs: number;
  /** Pictures are stretched while this lasts, and drawn again when it ends. */
  zooming: boolean;
  /** The clip with keyboard focus. It is always drawn, because focus is lost with what it is on. */
  focused: string | null;
  scrollLeft: number;
  /** How many tracks are out of sight below. */
  moreBelow: number;
  /** Width of the visible part of the lanes. */
  width: number;
  /** Too narrow for the buttons of a track, and used with a finger. */
  phone: boolean;
  snapping: boolean;
  closeGaps: boolean;
  /** Playing moves the view along until someone scrolls away. */
  following: boolean;

  /** The clip that follows the pointer while the others make room for it. */
  lifted: { id: string; startMs: number } | null;
  snapMs: number | null;
  /** Text next to the pointer, such as how much a trim takes off. */
  hint: { text: string; x: number; y: number; warn: boolean } | null;
  marquee: { left: number; top: number; width: number; height: number } | null;
  /** Where a new track will appear when the drag ends. */
  newTrack: "above" | "below" | null;
  /** Shown by the preview instead of the playhead position, so a trim can be seen. */
  peekMs: number | null;
  /** Files dropped from the computer that still have to arrive. */
  arriving: Arriving[];
  dragging: boolean;
  /** The open comment, or the time of a new one. */
  comment: string | number | null;
}

export const view = createStore<ViewState>()(
  subscribeWithSelector(
    (): ViewState => ({
      pxPerMs: 0.05,
      zooming: false,
      focused: null,
      scrollLeft: 0,
      moreBelow: 0,
      width: 1000,
      phone: false,
      snapping: true,
      closeGaps: true,
      following: true,
      lifted: null,
      snapMs: null,
      hint: null,
      marquee: null,
      newTrack: null,
      peekMs: null,
      arriving: [],
      dragging: false,
      comment: null,
    }),
  ),
);
export const useView = <T>(select: (state: ViewState) => T): T => useStore(view, select);

export const endDrag = () =>
  view.setState({
    lifted: null,
    snapMs: null,
    hint: null,
    marquee: null,
    newTrack: null,
    peekMs: null,
    dragging: false,
  });

/** As `sm`. */
export const NOT_PHONE = "(min-width: 640px)";

/** Width of the track names. */
export const headerPx = ({ phone } = view.getState()) => (phone ? 76 : 152);
export const RULER_PX = 22;
export const MARKERS_PX = 24;
export const ROW_GAP_PX = 3;
/** Above the first track. This part stays in place while the tracks scroll. */
export const TOP_PX = RULER_PX + MARKERS_PX + ROW_GAP_PX;

/** Height of the sound of a main clip, under its pictures. */
export const SOUND_PX = 20;

const ROW_PX: Record<Track["role"], number> = {
  main: 72,
  overlay: 36,
  captions: 26,
  voice: 38,
  music: 36,
  sfx: 30,
};
const FINGER_PX = 44;
export const rowHeight = (track: Track) =>
  Math.max(ROW_PX[track.role], view.getState().phone ? FINGER_PX : 0);

/** Top layer first, as on the screen, then sound. */
export const rowsOf = (doc: ProjectDoc): Track[] => [
  ...doc.tracks.filter((t) => t.kind === "visual").reverse(),
  ...doc.tracks.filter((t) => t.kind === "audio"),
];

// Zoom --------------------------------------------------------------------------------------------

const MAX_PX_PER_FRAME = 24;
/** Browsers stop laying out elements beyond about 16 million pixels. */
const MAX_CONTENT_PX = 12_000_000;

export function zoomRange(doc: ProjectDoc, width: number) {
  const duration = Math.max(projectDurationMs(doc), 5000);
  const fit = (width * 0.95) / duration;
  const most = Math.min((MAX_PX_PER_FRAME * doc.canvas.fps) / 1000, MAX_CONTENT_PX / duration);
  return { fit, least: fit / 2, most: Math.max(most, fit) };
}

export const contentWidth = (durationMs: number, pxPerMs: number, width: number) =>
  Math.max(width, durationMs * pxPerMs + width / 2);

const STILL_MS = 150;
let still: ReturnType<typeof setTimeout> | undefined;

/** Zooms so that the time at `anchorPx` from the left edge of the lanes stays under it. */
export function zoomTo(doc: ProjectDoc, pxPerMs: number, anchorPx?: number, playheadMs = 0) {
  const now = view.getState();
  const { least, most } = zoomRange(doc, now.width);
  const next = Math.min(most, Math.max(least, pxPerMs));
  const playheadPx = playheadMs * now.pxPerMs - now.scrollLeft;
  const onScreen = playheadPx >= 0 && playheadPx <= now.width;
  const at = anchorPx ?? (onScreen ? playheadPx : now.width / 2);
  const time = (now.scrollLeft + at) / now.pxPerMs;
  view.setState({ pxPerMs: next, scrollLeft: Math.max(0, time * next - at), zooming: true });
  clearTimeout(still);
  still = setTimeout(endZoom, STILL_MS);
}

export const endZoom = () => view.setState({ zooming: false });

export function zoomToFit(doc: ProjectDoc) {
  view.setState({ pxPerMs: zoomRange(doc, view.getState().width).fit, scrollLeft: 0 });
}

// Time as text ------------------------------------------------------------------------------------

/** 14 s 6 frames at 30 fps is 0:14.06. */
export function timecode(ms: number, fps: number): string {
  const frames = Math.round((Math.abs(ms) * fps) / 1000);
  const seconds = Math.floor(frames / fps);
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const start = hours ? `${hours}:${two(minutes)}` : `${minutes}`;
  return `${start}:${two(seconds % 60)}.${two(frames % fps)}`;
}

export function spoken(ms: number, fps: number): string {
  const frames = Math.round((ms * fps) / 1000);
  const minutes = Math.floor(frames / fps / 60);
  const parts = [
    [minutes, "minute"],
    [Math.floor(frames / fps) % 60, "second"],
    [frames % fps, "frame"],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`);
  return said.join(" ") || "0 seconds";
}
