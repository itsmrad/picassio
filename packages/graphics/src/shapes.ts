import { clamp01, noise } from "./ease.ts";
import type { Box, Picture, Stage } from "./stage.ts";

export interface Point {
  x: number;
  y: number;
}

type Ctx = CanvasRenderingContext2D;

/** Starts a path: call fill or stroke after it. */
export function roundRect(ctx: Ctx, box: Box, radius: number) {
  ctx.beginPath();
  const w = Math.max(0, box.w);
  const h = Math.max(0, box.h);
  ctx.roundRect(box.x, box.y, w, h, Math.max(0, Math.min(radius, w / 2, h / 2)));
}

export function circle(ctx: Ctx, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
}

export function fillBox(ctx: Ctx, box: Box, color: string, radius = 0) {
  ctx.fillStyle = color;
  if (radius > 0) {
    roundRect(ctx, box, radius);
    ctx.fill();
  } else ctx.fillRect(box.x, box.y, Math.max(0, box.w), Math.max(0, box.h));
}

export function curvePoints(a: Point, b: Point, c: Point, d: Point, steps = 24): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const n = 1 - t;
    const at = (p: "x" | "y") =>
      n ** 3 * a[p] + 3 * n * n * t * b[p] + 3 * n * t * t * c[p] + t ** 3 * d[p];
    return { x: at("x"), y: at("y") };
  });
}

export function arcPoints(x: number, y: number, r: number, from: number, to: number): Point[] {
  const steps = Math.max(6, Math.ceil(Math.abs(to - from) * 12));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps;
    return { x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r };
  });
}

/** The first `progress` of a line, and where its tip is. */
export function trim(
  points: Point[],
  progress: number,
): { points: Point[]; tip: Point; angle: number } {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let left = lengths.reduce((a, b) => a + b, 0) * clamp01(progress);
  const kept = [points[0]!];
  let angle = 0;
  for (let i = 0; i < lengths.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (left <= 0 && kept.length > 1) break;
    angle = Math.atan2(b.y - a.y, b.x - a.x);
    const part = lengths[i] ? Math.min(1, left / lengths[i]!) : 1;
    kept.push({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part });
    left -= lengths[i]!;
  }
  return { points: kept, tip: kept.at(-1)!, angle };
}

/** Moves points a little, the way a hand would. `rough` themes redraw the line a few times a second. */
export function shaky(s: Stage, points: Point[], amount = 1): Point[] {
  const { rough } = s.theme.shape;
  if (!rough || !amount) return points;
  const size = rough * amount * 5 * s.u;
  const drawing = rough > 0.5 ? Math.floor(s.realMs / 160) % 3 : 0;
  const step = 34 * s.u;
  const dense: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const parts = Math.max(1, Math.min(40, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step)));
    for (let k = 1; k <= parts; k++)
      dense.push({ x: a.x + ((b.x - a.x) * k) / parts, y: a.y + ((b.y - a.y) * k) / parts });
  }
  const seed = s.seed + drawing * 17;
  return dense.map((p, i) => ({
    x: p.x + noise(i * 0.7 + p.y * 0.01, seed) * size,
    y: p.y + noise(i * 0.7 + p.x * 0.01, seed + 5) * size,
  }));
}

export function trace(ctx: Ctx, points: Point[], close = false) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  if (close) ctx.closePath();
}

export interface LineStyle {
  color: string;
  width?: number;
  progress?: number;
  arrow?: boolean;
  dash?: number[];
  cap?: CanvasLineCap;
  rough?: number;
}

/** A line in the theme's hand, drawn as far as `progress`. */
export function line(s: Stage, points: Point[], style: LineStyle) {
  const progress = clamp01(style.progress ?? 1);
  if (progress <= 0 || points.length < 2) return;
  const { ctx } = s;
  const width = style.width ?? s.theme.shape.line * s.u;
  const hand = shaky(s, points, style.rough ?? 1);
  const part = progress < 1 || style.arrow ? trim(hand, progress) : null;
  ctx.save();
  ctx.strokeStyle = style.color;
  ctx.lineWidth = width;
  ctx.lineCap = style.cap ?? "round";
  ctx.lineJoin = "round";
  if (style.dash) ctx.setLineDash(style.dash);
  trace(ctx, part ? part.points : hand);
  ctx.stroke();
  if (part && style.arrow) {
    ctx.setLineDash([]);
    const size = Math.max(width * 3.2, 16 * s.u) * Math.min(1, progress * 4);
    trace(
      ctx,
      [2.6, -2.6]
        .map((turn, i) => ({
          x: part.tip.x + Math.cos(part.angle + turn) * size,
          y: part.tip.y + Math.sin(part.angle + turn) * size,
          i,
        }))
        .toSpliced(1, 0, { ...part.tip, i: 1 }),
    );
    ctx.stroke();
  }
  ctx.restore();
}

export function boxPoints(box: Box): Point[] {
  const { x, y, w, h } = box;
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
    { x, y },
  ];
}

/** A panel in the theme's shape: rounded, square, or outlined by hand. */
export function panel(s: Stage, box: Box, fill: string, outline?: string) {
  const { ctx, theme, u } = s;
  const radius = theme.shape.radius * u;
  if (theme.shape.rough > 0.3) {
    trace(ctx, shaky(s, roundedPoints(box, radius)), true);
    ctx.fillStyle = fill;
    ctx.fill();
  } else fillBox(ctx, box, fill, radius);
  if (outline) {
    ctx.save();
    ctx.strokeStyle = outline;
    ctx.lineWidth = theme.shape.line * u;
    ctx.lineJoin = "round";
    if (theme.shape.rough > 0.3) trace(ctx, shaky(s, roundedPoints(box, radius)), true);
    else roundRect(ctx, box, radius);
    ctx.stroke();
    ctx.restore();
  }
}

export function roundedPoints(box: Box, radius: number): Point[] {
  const r = Math.max(0.01, Math.min(radius, box.w / 2, box.h / 2));
  const corner = (x: number, y: number, from: number) =>
    Array.from({ length: 6 }, (_, i) => {
      const angle = from + (i / 5) * (Math.PI / 2);
      return { x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r };
    });
  const { x, y, w, h } = box;
  const points = [
    ...corner(x + w - r, y + r, -Math.PI / 2),
    ...corner(x + w - r, y + h - r, 0),
    ...corner(x + r, y + h - r, Math.PI / 2),
    ...corner(x + r, y + r, Math.PI),
  ];
  return [...points, points[0]!];
}

export interface Crop {
  /** 1 is no enlargement. */
  zoom?: number;
  /** The part to keep in view, from 0 to 1. */
  focusX?: number;
  focusY?: number;
}

/** The part of a picture that fills a box, in the picture's own pixels. */
function cropOf(picture: Picture, box: Box, { zoom = 1, focusX = 0.5, focusY = 0.5 }: Crop) {
  const scale = Math.max(box.w / picture.width, box.h / picture.height) * Math.max(1, zoom);
  const w = box.w / scale;
  const h = box.h / scale;
  // The focus sits in the middle of the box, unless the picture ends first.
  const x = Math.max(0, Math.min(picture.width - w, picture.width * focusX - w / 2));
  const y = Math.max(0, Math.min(picture.height - h, picture.height * focusY - h / 2));
  return { x, y, w, h, scale };
}

/** Fills the box with the picture, cropped, keeping the focus in view. */
export function coverImage(ctx: Ctx, picture: Picture, box: Box, crop: Crop = {}) {
  const { x, y, w, h } = cropOf(picture, box, crop);
  ctx.drawImage(picture.source, x, y, w, h, box.x, box.y, box.w, box.h);
}

/** Where a spot of the picture, from 0 to 1, lands on screen. */
export function spotIn(picture: Picture, box: Box, crop: Crop, spot: Point): Point {
  const { x, y, scale } = cropOf(picture, box, crop);
  return {
    x: box.x + (spot.x * picture.width - x) * scale,
    y: box.y + (spot.y * picture.height - y) * scale,
  };
}

type Pair = [number, number];

/** Drops points that lie on the line between their neighbours. */
export function simplify(points: Pair[], tolerance: number): Pair[] {
  const [a, b] = [points[0]!, points.at(-1)!];
  let far = 0;
  let at = 0;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  points.forEach(([x, y], i) => {
    const away =
      length < 1e-6
        ? Math.hypot(x - a[0], y - a[1])
        : Math.abs((b[0] - a[0]) * (a[1] - y) - (a[0] - x) * (b[1] - a[1])) / length;
    if (away > far) [far, at] = [away, i];
  });
  if (far <= tolerance) return [a, b];
  return [
    ...simplify(points.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(at), tolerance),
  ];
}
