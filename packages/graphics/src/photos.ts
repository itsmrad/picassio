import { alpha, mix } from "./color.ts";
import { clamp01, EASE, lerp } from "./ease.ts";
import { icon } from "./icons.ts";
import { coverImage, fillBox, roundRect } from "./shapes.ts";
import type { Box, Picture, Stage } from "./stage.ts";

export interface Move {
  /** Enlargement at the start and at the end of the clip. */
  zoom?: [number, number];
  /** The part to keep in view, from 0 to 1. */
  focus?: { x: number; y: number };
  /** Slides across the picture, from -1 to 1. */
  pan?: number;
  fromMs?: number;
  /** It moves no further after this. */
  untilMs?: number;
}

/** How long a print takes to land. */
export const PRINT_MS = 620;

/** A picture that fills a box and moves slowly for as long as it is shown. */
export function photo(s: Stage, picture: Picture | null, box: Box, move: Move = {}) {
  const { ctx, colors } = s;
  if (!picture) {
    fillBox(ctx, box, mix(colors.surface, colors.muted, 0.25));
    const size = Math.min(box.w, box.h) * 0.3;
    const at = { x: box.x + (box.w - size) / 2, y: box.y + (box.h - size) / 2, w: size, h: size };
    icon(s, "image", at, { color: colors.muted, weight: 0.6 });
    return;
  }
  const start = move.fromMs ?? 0;
  const p = clamp01((s.realMs - start) / Math.max(1, (move.untilMs ?? s.durationMs) - start));
  const [from, to] = move.zoom ?? [1.04, 1.16];
  const focus = move.focus ?? { x: 0.5, y: 0.5 };
  coverImage(ctx, picture, box, {
    zoom: lerp(from, to, p),
    focusX: focus.x + (move.pan ?? 0) * (p - 0.5) * 0.6,
    focusY: focus.y,
  });
}

/** A printed photo lying on the page: a pale edge, a shadow, a slight tilt. */
export function photoPrint(
  s: Stage,
  picture: Picture | null,
  room: Box,
  { at = 0, tilt = 0, move = {} as Move, edge = 0.03 } = {},
) {
  const p = s.arrive(at, PRINT_MS);
  if (p <= 0) return;
  const { ctx, u, theme, colors } = s;
  const short = Math.min(room.w, room.h);
  // Room for the tilt, so corners stay inside.
  const spare = Math.abs(Math.sin((tilt * Math.PI) / 180)) * Math.max(room.w, room.h) * 0.5;
  const box = {
    x: -room.w / 2 + spare,
    y: -room.h / 2 + spare,
    w: room.w - spare * 2,
    h: room.h - spare * 2,
  };
  const outlined = theme.cartoon.outline > 0;
  ctx.save();
  ctx.translate(room.x + room.w / 2, room.y + room.h / 2 + (1 - p) * 120 * u);
  ctx.rotate(((tilt + (1 - p) * 7) * Math.PI) / 180);
  ctx.scale(0.86 + 0.14 * p, 0.86 + 0.14 * p);
  ctx.globalAlpha *= EASE.soft(clamp01(p * 2));
  const radius = Math.min(theme.shape.radius, 22) * u;
  const drop = 14 * u;
  fillBox(ctx, { ...box, x: box.x + drop, y: box.y + drop }, alpha(colors.ink, 0.22), radius);
  const paper = "#fbfaf5";
  fillBox(ctx, box, paper, radius);
  const rim = short * edge;
  const inner = { x: box.x + rim, y: box.y + rim, w: box.w - rim * 2, h: box.h - rim * 2 };
  const round = Math.max(0, radius - rim);
  ctx.save();
  // Clipping a turned box is slow, and square corners do not need it.
  if (round) {
    roundRect(ctx, inner, round);
    ctx.clip();
  }
  photo(s, picture, inner, { fromMs: at, ...move });
  ctx.restore();
  if (outlined) {
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = theme.cartoon.outline * u;
    roundRect(ctx, box, radius);
    ctx.stroke();
  }
  ctx.restore();
}
