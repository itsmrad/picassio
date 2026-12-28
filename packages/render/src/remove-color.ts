import type { RemoveColor } from "@picassio/core";
import { borrowCanvas, type Ctx, type Source, smoothingFor } from "./layers.ts";

/** A colour with less than this between its strongest and weakest channel is treated as gray. */
const LEAST_COLOR = 40;
/**
 * How far from a gray one other colours still count as a little of it, in steps of 255. Edge pixels
 * further away keep their share of it, which leaves an outline. A wider reach would take that off,
 * but a gray shirt looks just like black mixed with white, and would become see-through.
 */
const GRAY_REACH = 64;

/** Hands `use` the picture with one colour see-through. `width`: canvas pixels it is drawn across. */
export function withoutColor(
  ctx: Ctx,
  source: Source,
  width: number,
  settings: RemoveColor,
  use: (source: Source) => void,
) {
  // More pixels than are shown only take time. Halves, so that a slow zoom does not flicker.
  let shrink = 1;
  while (source.width / (shrink * 2) >= width && shrink < 16) shrink *= 2;
  const size = {
    width: Math.max(1, Math.round(source.width / shrink)),
    height: Math.max(1, Math.round(source.height / shrink)),
  };
  borrowCanvas(
    ctx,
    size,
    (layer, canvas) => {
      const { image, x, y, width: w, height: h } = source;
      layer.imageSmoothingQuality = smoothingFor(1 / shrink);
      layer.drawImage(image, x, y, w, h, 0, 0, size.width, size.height);
      const pixels = layer.getImageData(0, 0, size.width, size.height);
      removeColor(pixels.data, settings);
      layer.putImageData(pixels, 0, 0);
      use({ image: canvas, x: 0, y: 0, ...size });
    },
    true,
  );
}

/**
 * Changes RGBA pixels in place. For each one it finds the share of the removed colour in it, from
 * 0 to 1: a hair in front of green that covers half a pixel has a share of a half. The share decides
 * how see-through the pixel is, and is taken out of its colour.
 *
 * For green the share is how far green stands above the stronger of red and blue, so white, skin,
 * yellow, and cyan have none of it. For a mix such as magenta it is how far both stand above the third.
 */
export function removeColor(data: Uint8ClampedArray, { color, ...settings }: RemoveColor) {
  const removed = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)) as Three;
  const [red, green, blue] = removed;
  const [first, second, third] = [0, 1, 2].sort((a, b) => removed[b]! - removed[a]!) as Three;
  const [most, middle, least] = [removed[first]!, removed[second]!, removed[third]!];
  const isGray = most - least < LEAST_COLOR;
  const isMix = middle - least > most - middle;

  const full = isGray ? GRAY_REACH : isMix ? middle - least : most - middle;
  const { opacity, taken, stretch } = tables(full, settings);

  // Whole pixels at once, as 0xaabbggrr, which takes half the time of single channels.
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const [toFirst, toSecond, toThird] = [first * 8, second * 8, third * 8];
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i]!;
    let excess: number;
    if (isGray) {
      const r = Math.abs((pixel & 255) - red);
      const g = Math.abs(((pixel >>> 8) & 255) - green);
      const b = Math.abs(((pixel >>> 16) & 255) - blue);
      excess = GRAY_REACH - Math.max(r, g, b);
    } else {
      const a = (pixel >>> toFirst) & 255;
      const b = (pixel >>> toSecond) & 255;
      const c = (pixel >>> toThird) & 255;
      excess = isMix ? Math.min(a, b) - c : a - Math.max(b, c);
    }
    if (excess <= 0) continue;
    const kept = opacity[excess]!;
    if (kept === 0) {
      pixels[i] = 0;
      continue;
    }
    const out = taken[excess]!;
    const by = stretch[excess]!;
    const r = byte(((pixel & 255) - out * red) * by);
    const g = byte((((pixel >>> 8) & 255) - out * green) * by);
    const b = byte((((pixel >>> 16) & 255) - out * blue) * by);
    pixels[i] = r | (g << 8) | (b << 16) | (byte((pixel >>> 24) * kept) << 24);
  }
}

const byte = (value: number) => (value <= 0 ? 0 : value >= 255 ? 255 : (value + 0.5) | 0);

type Three = [number, number, number];

/** What to do for every possible excess of the removed colour. `full` is that of the colour itself. */
function tables(full: number, { amount, softness, spill }: Omit<RemoveColor, "color">) {
  const opacity = new Float64Array(256);
  const taken = new Float64Array(256);
  const stretch = new Float64Array(256);
  /** Shares from which a pixel is gone, and up to which it is whole. */
  const gone = Math.max(0.02, 1 - amount);
  const whole = Math.min(gone - 0.01, gone * (1 - softness));
  for (let excess = 0; excess < 256; excess++) {
    const share = excess / full;
    opacity[excess] = Math.min(1, Math.max(0, (gone - share) / (gone - whole)));
    taken[excess] = Math.min(share, 0.99) * spill;
    stretch[excess] = 1 / (1 - taken[excess]!);
  }
  return { opacity, taken, stretch };
}
