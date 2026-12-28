// Copyright (c) MatchCut Studio contributors
// MIT https://github.com/vedantdhande04/matchcut-studio
import type { TransitionType } from "@picassio/core";
import { ease, mix } from "./animate.ts";
import { type Ctx, drawBlurred, onLayer, stamp } from "./layers.ts";

type Size = { width: number; height: number };
type Draw = (ctx: Ctx) => void;

/**
 * Draws a moment between two clips. Without a clip before, the new one arrives out of nothing,
 * so the same transitions also bring in overlays.
 */
export function drawTransition(
  ctx: Ctx,
  canvas: Size,
  type: TransitionType,
  progress: number,
  clips: { from: Draw | null; to: Draw; toIsSolid: boolean },
) {
  const { width: w, height: h } = canvas;
  const p = ease("inOut", progress);
  const from = clips.from ?? (() => {});
  const blend = (before: Draw, after: Draw, amount: number) =>
    mixed(ctx, before, after, amount, clips.toIsSolid);
  // Whole pixels, so no seam shows between the two pictures.
  const pixel = w / ctx.canvas.width;
  const snap = (n: number) => Math.round(n / pixel) * pixel;
  const moved = (draw: Draw, x: number, y: number) => {
    ctx.save();
    ctx.translate(x, y);
    // Pictures may be larger than the canvas, so keep each one inside its own frame.
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    draw(ctx);
    ctx.restore();
  };
  const push = (x: number, y: number) => {
    const [dx, dy] = [snap(x * p * w), snap(y * p * h)];
    moved(from, -dx, -dy);
    moved(clips.to, x * w - dx, y * h - dy);
  };

  switch (type) {
    case "crossfade":
      return blend(from, clips.to, progress);
    case "fadeBlack":
      return dip(ctx, canvas, "#000000", progress, clips);
    case "fadeWhite":
      return dip(ctx, canvas, "#ffffff", progress, clips);
    case "slideLeft":
      return push(1, 0);
    case "slideRight":
      return push(-1, 0);
    case "slideUp":
      return push(0, 1);
    case "slideDown":
      return push(0, -1);
    case "tornPaper": {
      if (p <= 0) return from(ctx);
      if (p >= 1) return clips.to(ctx);
      const edge = 1 - p;
      const y = h * (1.16 * edge - 0.15);
      const tear = () => {
        ctx.beginPath();
        ctx.moveTo(0, h * 1.2);
        for (let n = 0; n <= 54; n++)
          ctx.lineTo((n * w) / 54, y + (h * (n * 4 + Math.sin(38 * n) * 9)) / 1920);
        ctx.lineTo(w, h * 1.2);
        ctx.closePath();
      };
      ctx.save();
      tear();
      ctx.rect(0, 0, w, h);
      ctx.clip("evenodd");
      from(ctx);
      ctx.restore();
      ctx.save();
      tear();
      ctx.lineWidth = (h * 42) / 1920;
      ctx.strokeStyle = "#fff5dc";
      ctx.stroke();
      ctx.clip();
      ctx.translate(0, (h * 165 * edge) / 1920);
      clips.to(ctx);
      ctx.restore();
      return;
    }
    case "wipe": {
      const edge = snap(p * w);
      const strip = (draw: Draw, x: number, width: number) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, 0, width, h);
        ctx.clip();
        draw(ctx);
        ctx.restore();
      };
      strip(from, edge, w - edge);
      strip(clips.to, 0, edge);
      return;
    }
    case "zoom": {
      // Push into the old picture, then settle back out of the new one.
      const zoomed = (draw: Draw, size: number) => (layer: Ctx) => {
        layer.translate(w / 2, h / 2);
        layer.scale(size, size);
        layer.translate(-w / 2, -h / 2);
        draw(layer);
      };
      const cross = ease("inOut", (progress - 0.25) / 0.5);
      return blend(
        zoomed(from, mix(1, 1.6, ease("in", progress))),
        zoomed(clips.to, mix(1.6, 1, ease("out", progress))),
        cross,
      );
    }
    case "blur": {
      const blur = Math.sin(Math.PI * progress) * Math.min(w, h) * 0.035;
      const blurred = (draw: Draw) => (layer: Ctx) => {
        if (blur < 0.5) return draw(layer);
        onLayer(layer, draw, (sharp) => {
          layer.save();
          layer.translate(w / 2, h / 2);
          const source = { image: sharp, x: 0, y: 0, width: sharp.width, height: sharp.height };
          drawBlurred(layer, source, w, h, blur);
          layer.restore();
        });
      };
      return blend(blurred(from), blurred(clips.to), p);
    }
  }
}

/** A true mix of two pictures: both are weighted, so nothing under them shows through halfway. */
function mixed(ctx: Ctx, from: Draw, to: Draw, amount: number, toIsSolid: boolean) {
  const direct = (draw: Draw, alpha: number) => {
    ctx.save();
    ctx.globalAlpha *= alpha;
    draw(ctx);
    ctx.restore();
  };
  if (amount <= 0) return direct(from, 1);
  if (amount >= 1) return direct(to, 1);
  if (toIsSolid) {
    // A solid picture hides exactly as much as it adds, so no layers are needed.
    direct(from, 1);
    direct(to, amount);
    return;
  }
  onLayer(
    ctx,
    (sum) => {
      onLayer(sum, from, (layer) => stamp(sum, layer, 1 - amount));
      onLayer(sum, to, (layer) => stamp(sum, layer, amount, "lighter"));
    },
    (sum) => stamp(ctx, sum),
  );
}

/** Goes to a plain colour and comes back as the next clip. Only the clip itself is coloured. */
function dip(
  ctx: Ctx,
  canvas: Size,
  color: string,
  progress: number,
  clips: { from: Draw | null; to: Draw },
) {
  const leaving = clips.from !== null && progress < 0.5;
  const amount = clips.from ? 1 - Math.abs(2 * progress - 1) : 1 - progress;
  onLayer(
    ctx,
    (layer) => {
      (leaving ? clips.from! : clips.to)(layer);
      layer.globalCompositeOperation = "source-atop";
      layer.globalAlpha = amount;
      layer.fillStyle = color;
      layer.fillRect(0, 0, canvas.width, canvas.height);
    },
    (layer) => stamp(ctx, layer),
  );
}
