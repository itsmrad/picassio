import type { ColorAdjust } from "@picassio/core";
import {
  borrowCanvas,
  type Ctx,
  drawBlurred,
  hasFilters,
  newCanvas,
  onLayer,
  type Source,
  stamp,
} from "./layers.ts";

export type Box = {
  source: Source;
  /** Size on the project canvas, centred on the origin. */
  width: number;
  height: number;
  /** Corner radius as a fraction of the shorter side. */
  radius: number;
  /** False when the picture may have see-through parts, or leaves part of the canvas free. */
  fillsCanvas: boolean;
};

/** Draws a picture with its colour adjustments. `scale` is device pixels per project pixel. */
export function drawPicture(
  ctx: Ctx,
  box: Box,
  color: ColorAdjust,
  look: { alpha: number; scale: number; canvasHeight: number; frame: number },
) {
  const { width, height } = box;
  const { brightness, contrast, saturation, temperature, vignette, grain } = color;
  const blur = (color.blur * look.canvasHeight) / 1080;
  const tones = brightness !== 0 || contrast !== 0 || saturation !== 0;
  const filters = hasFilters(ctx);

  const base = (target: Ctx) => {
    target.save();
    if (box.radius > 0) {
      target.beginPath();
      const radius = box.radius * Math.min(width, height);
      target.roundRect(-width / 2, -height / 2, width, height, radius);
      target.clip();
    }
    if (tones && filters) {
      target.filter = `brightness(${1 + brightness}) contrast(${1 + contrast}) saturate(${1 + saturation})`;
    }
    if (blur > 0) {
      drawBlurred(target, box.source, width, height, blur);
    } else {
      const { image, x, y, width: w, height: h } = box.source;
      target.imageSmoothingQuality = "medium";
      target.drawImage(image, x, y, w, h, -width / 2, -height / 2, width, height);
    }
    target.restore();
  };

  if (!temperature && !vignette && !grain && (!tones || filters)) {
    ctx.save();
    ctx.globalAlpha *= look.alpha;
    base(ctx);
    ctx.restore();
    return;
  }

  onLayer(
    ctx,
    (layer) => {
      base(layer);
      // Blend modes also paint see-through parts, so cut those out again afterwards.
      const blend = () => {
        if (tones && !filters) blendTones(layer, color, width, height);
        if (temperature) {
          const t = Math.abs(temperature);
          const [strong, mild] = [Math.round(255 * (1 - 0.4 * t)), Math.round(255 * (1 - 0.1 * t))];
          const tint =
            temperature > 0 ? `rgb(255,${mild},${strong})` : `rgb(${strong},${mild},255)`;
          fill(layer, "multiply", tint, width, height);
        }
      };
      if (box.fillsCanvas) {
        blend();
      } else if (temperature || (tones && !filters)) {
        borrowCanvas(ctx, ctx.canvas, (shape, shapeCanvas) => {
          stamp(shape, layer.canvas as OffscreenCanvas);
          blend();
          stamp(layer, shapeCanvas, 1, "destination-in");
        });
      }
      if (vignette) {
        const radius = Math.hypot(width, height) / 2;
        const shade = layer.createRadialGradient(0, 0, radius * 0.45, 0, 0, radius);
        shade.addColorStop(0, "rgba(0,0,0,0)");
        shade.addColorStop(1, `rgba(0,0,0,${vignette * 0.85})`);
        fill(layer, "source-atop", shade, width, height);
      }
      if (grain) {
        layer.save();
        const size = (GRAIN_SIZE * 1.5 * look.canvasHeight) / 1080;
        // A new offset per frame makes the grain move. It repeats exactly on every render.
        const shiftX = ((look.frame * 73) % 97) / 97;
        const shiftY = ((look.frame * 41) % 89) / 89;
        layer.globalCompositeOperation = "source-atop";
        layer.globalAlpha = grain * 0.35;
        layer.translate(-width / 2 - shiftX * size, -height / 2 - shiftY * size);
        layer.scale(size / GRAIN_SIZE, size / GRAIN_SIZE);
        layer.fillStyle = layer.createPattern(grainTile(ctx), "repeat")!;
        layer.fillRect(
          0,
          0,
          ((width + size) * GRAIN_SIZE) / size,
          ((height + size) * GRAIN_SIZE) / size,
        );
        layer.restore();
      }
    },
    (layer) => stamp(ctx, layer, look.alpha * ctx.globalAlpha),
  );
}

function fill(
  ctx: Ctx,
  operation: GlobalCompositeOperation,
  style: string | CanvasGradient,
  width: number,
  height: number,
  alpha = 1,
) {
  ctx.save();
  ctx.globalCompositeOperation = operation;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = style;
  ctx.fillRect(-width / 2 - 1, -height / 2 - 1, width + 2, height + 2);
  ctx.restore();
}

/**
 * The brightness, contrast, and saturation filters, made from blend modes.
 * shortcut: raising saturation does nothing here, add it when such a browser matters for editing.
 */
function blendTones(ctx: Ctx, color: ColorAdjust, width: number, height: number) {
  const gray = (value: number) => {
    const v = Math.round(255 * value);
    return `rgb(${v},${v},${v})`;
  };
  /** Multiplies by `gain`, which may be over 1. */
  const multiply = (gain: number) =>
    gain < 1
      ? fill(ctx, "multiply", gray(gain), width, height)
      : fill(ctx, "color-dodge", gray(1 - 1 / gain), width, height);

  if (color.brightness) multiply(1 + color.brightness);
  if (color.contrast < 0) {
    fill(ctx, "source-over", gray(0.5), width, height, -color.contrast);
  } else if (color.contrast > 0) {
    const reach = 0.5 / (1 + color.contrast);
    multiply(1 / (0.5 + reach));
    fill(ctx, "color-burn", gray(1 - (0.5 - reach) / (0.5 + reach)), width, height);
  }
  if (color.saturation < 0) {
    fill(ctx, "color", gray(0.5), width, height, -color.saturation);
  }
}

const GRAIN_SIZE = 256;
let grainCanvas: OffscreenCanvas | undefined;

/** Black and white specks from a fixed seed. */
function grainTile(like: Ctx): OffscreenCanvas {
  if (grainCanvas) return grainCanvas;
  grainCanvas = newCanvas(like, GRAIN_SIZE, GRAIN_SIZE);
  const ctx = grainCanvas.getContext("2d")!;
  const pixels = ctx.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  let seed = 1;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = seed / 2 ** 32;
    pixels.data.fill(value < 0.5 ? 0 : 255, i, i + 3);
    pixels.data[i + 3] = Math.abs(value - 0.5) * 2 * 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return grainCanvas;
}
