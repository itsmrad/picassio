import { type ClipOf, stripTileAt } from "@picassio/core";
import { useLayoutEffect, useRef } from "react";
import { useTheme } from "../lib/theme.ts";
import { usePeaks, useStill, useStrip } from "./media.ts";
import { useView } from "./view.ts";
import { drawWaveform } from "./waveform.ts";

/** The part of a clip that is near the screen, in pixels from the clip's left edge. */
export interface Span {
  left: number;
  width: number;
}

type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

function Picture(props: {
  span: Span;
  height: number;
  /** Distance from the lower edge of the clip. */
  bottom?: number;
  pxPerMs: number;
  /** What the picture depends on besides its size. A clip that only moves is not drawn again. */
  of: unknown[];
  draw: Draw;
}) {
  const { span, height, bottom = 1, pxPerMs, draw, of } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const zooming = useView((s) => s.zooming);
  const drawn = useRef<{ span: Span; pxPerMs: number } | null>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const place = (left: number, width: number) => {
      canvas.style.left = `${left}px`;
      canvas.style.width = `${width}px`;
    };
    const last = drawn.current;
    if (zooming) {
      // What only just came into view stays empty: drawn now, it would be the wrong size next frame.
      if (!last) return;
      const scale = pxPerMs / last.pxPerMs;
      place(last.span.left * scale, last.span.width * scale);
      return;
    }
    place(span.left, span.width);
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.ceil(span.width * ratio);
    canvas.height = Math.ceil(height * ratio);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(ratio, ratio);
    draw(ctx, span.width, height);
    drawn.current = { span, pxPerMs };
  }, [zooming, span.left, span.width, height, pxPerMs, ...of]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute"
      style={{ height, bottom }}
    />
  );
}

/** Draws tiles of one frame each, left to right, asking `source` what each tile shows. */
function row(
  span: Span,
  height: number,
  ratio: number,
  source: (centrePx: number) => [CanvasImageSource, number, number, number, number],
): Draw {
  const width = Math.max(8, height * ratio);
  return (ctx) => {
    for (let i = Math.floor(span.left / width); i * width < span.left + span.width; i++) {
      const [image, sx, sy, sw, sh] = source((i + 0.5) * width);
      ctx.drawImage(image, sx, sy, sw, sh, i * width - span.left, 0, width, height);
    }
  };
}

export function Filmstrip(props: {
  clip: ClipOf<"video">;
  /** Length of the source. */
  sourceMs: number;
  ratio: number;
  span: Span;
  height: number;
  bottom: number;
  pxPerMs: number;
}) {
  const { clip, sourceMs, ratio, span, height, bottom, pxPerMs } = props;
  const strip = useStrip(clip.assetId);
  if (!strip) return null;
  const tileWidth = 2 * Math.round((strip.height * Math.min(8, Math.max(1 / 8, ratio))) / 2);
  const tiles = Math.max(1, Math.round(strip.width / tileWidth));
  const layout = { tiles, tileMs: sourceMs / tiles };
  const played = { fromMs: clip.inMs, toMs: clip.inMs + clip.durationMs * clip.speed };
  const draw = row(span, height, ratio, (centre) => {
    const at = clip.inMs + (centre / pxPerMs) * clip.speed;
    return [strip, stripTileAt(at, played, layout) * tileWidth, 0, tileWidth, strip.height];
  });
  const of = [strip, ratio, clip.inMs, clip.speed, clip.durationMs];
  return (
    <Picture span={span} height={height} bottom={bottom} pxPerMs={pxPerMs} of={of} draw={draw} />
  );
}

export function Still(props: { assetId: string; span: Span; height: number; pxPerMs: number }) {
  const { assetId, span, height, pxPerMs } = props;
  const still = useStill(assetId);
  if (!still) return null;
  const draw = row(span, height, still.width / still.height, () => [
    still,
    0,
    0,
    still.width,
    still.height,
  ]);
  return <Picture span={span} height={height} pxPerMs={pxPerMs} of={[still]} draw={draw} />;
}

export function Waveform(props: {
  clip: ClipOf<"video"> | ClipOf<"audio">;
  sourceMs: number;
  span: Span;
  height: number;
  pxPerMs: number;
  color: string;
}) {
  const { clip, sourceMs, span, height, pxPerMs, color } = props;
  const peaks = usePeaks(clip.assetId);
  const theme = useTheme((s) => s.shown);
  if (!peaks) return null;
  const perMs = peaks.length / sourceMs;
  const draw: Draw = (ctx, width) => {
    ctx.fillStyle = getComputedStyle(ctx.canvas).getPropertyValue(color);
    drawWaveform(ctx, {
      peaks,
      width,
      height,
      left: span.left,
      gain: 10 ** (clip.gainDb / 20),
      bucketAt: (px) => (clip.inMs + ((span.left + px) / pxPerMs) * clip.speed) * perMs,
    });
  };
  const of = [peaks, clip.inMs, clip.speed, clip.gainDb, color, theme];
  return <Picture span={span} height={height} pxPerMs={pxPerMs} of={of} draw={draw} />;
}
