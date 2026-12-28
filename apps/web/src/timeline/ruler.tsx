import { projectDurationMs } from "@picassio/core";
import { useEffect, useRef } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { useTheme } from "../lib/theme.ts";
import { RULER_PX, spoken, timecode, useView, view } from "./view.ts";

const LABEL_GAP_PX = 80;
/** Clear of the playhead's handle when it stands on the same tick. */
const LABEL_LEFT_PX = 9;
const FRAME_TICK_PX = 8;
const SECONDS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

/** Distance between labels in frames: the shortest round one with room for the text. */
function labelStep(fps: number, pxPerFrame: number) {
  const steps = [1, 2, 5, 10].filter((n) => n < fps).concat(SECONDS.map((s) => s * fps));
  return steps.find((n) => n * pxPerFrame >= LABEL_GAP_PX) ?? 3600 * fps;
}

interface Look {
  font: string;
  /** Of labels and their lines. */
  strong: string;
  weak: string;
}
function lookOf(canvas: HTMLCanvasElement): Look {
  const style = getComputedStyle(canvas);
  return {
    font: `11px ${style.fontFamily}`,
    strong: style.getPropertyValue("--text-3"),
    weak: style.getPropertyValue("--bg-3"),
  };
}

function draw(canvas: HTMLCanvasElement, fps: number, look: Look) {
  const { pxPerMs, scrollLeft, width } = view.getState();
  const ratio = Math.min(devicePixelRatio, 2);
  if (canvas.width !== Math.ceil(width * ratio)) canvas.width = Math.ceil(width * ratio);
  canvas.height = RULER_PX * ratio;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ratio, ratio);
  const pxPerFrame = (pxPerMs * 1000) / fps;
  const label = labelStep(fps, pxPerFrame);
  const parts = label > fps ? 5 : label;
  const tick = pxPerFrame >= FRAME_TICK_PX ? 1 : Math.max(1, label / parts);
  ctx.font = look.font;
  ctx.textBaseline = "middle";
  const first = Math.floor(scrollLeft / pxPerFrame / tick) * tick;
  const last = (scrollLeft + width) / pxPerFrame;
  for (let frame = first; frame <= last; frame += tick) {
    const x = Math.round(frame * pxPerFrame - scrollLeft) + 0.5;
    const labelled = Math.abs(frame / label - Math.round(frame / label)) < 0.001;
    ctx.fillStyle = labelled ? look.strong : look.weak;
    ctx.fillRect(x - 0.5, labelled ? 6 : RULER_PX - 5, 1, RULER_PX);
    if (!labelled) continue;
    const text = timecode((frame * 1000) / fps, fps);
    ctx.fillText(label >= fps ? text.slice(0, -3) : text, x + LABEL_LEFT_PX, 11);
  }
}

export function Ruler() {
  const ref = useRef<HTMLCanvasElement>(null);
  const fps = useEditor((s) => s.doc.canvas.fps);
  const duration = useEditor((s) => projectDurationMs(s.doc));
  const width = useView((s) => s.width);
  const theme = useTheme((s) => s.shown);
  useEffect(() => {
    const look = lookOf(ref.current!);
    // Gone while another timeline takes the place of this one, as on a change of layout.
    const redraw = () => ref.current && draw(ref.current, fps, look);
    redraw();
    void document.fonts.ready.then(redraw);
    return view.subscribe((s) => `${s.pxPerMs} ${s.scrollLeft} ${s.width}`, redraw);
  }, [fps, theme]);

  const slider = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const say = () => {
      const { timeMs } = playback.getState();
      slider.current?.setAttribute("aria-valuenow", String(Math.round(timeMs)));
      slider.current?.setAttribute("aria-valuetext", spoken(timeMs, fps));
    };
    say();
    // Silent while playing: a screen reader would never stop talking.
    return playback.subscribe((s) => (s.playing ? -1 : s.timeMs), say);
  }, [fps]);

  return (
    <div
      ref={slider}
      data-part="ruler"
      role="slider"
      tabIndex={0}
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={0}
      className="absolute inset-0 -outline-offset-2"
    >
      <canvas
        ref={ref}
        className="pointer-events-none tabular-nums"
        style={{ width, height: RULER_PX }}
      />
    </div>
  );
}
