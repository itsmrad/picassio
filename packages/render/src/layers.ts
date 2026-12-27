/** Canvas 2D subset shared by browsers and @napi-rs/canvas. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

type Surface = OffscreenCanvas;
type Size = { width: number; height: number };

/** A canvas of the same kind as the one being drawn on. */
export function newCanvas(like: Ctx, width: number, height: number): Surface {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if ("OffscreenCanvas" in globalThis) return new OffscreenCanvas(w, h);
  const NodeCanvas = like.canvas.constructor as typeof OffscreenCanvas;
  return new NodeCanvas(w, h);
}

const spare: Surface[] = [];

/** Lends a clear canvas for the length of `use`. Creating one per frame would be slow. */
export function borrowCanvas<T>(like: Ctx, size: Size, use: (ctx: Ctx, canvas: Surface) => T): T {
  const index = spare.findIndex((c) => c.width === size.width && c.height === size.height);
  const canvas = index >= 0 ? spare.splice(index, 1)[0]! : newCanvas(like, size.width, size.height);
  const ctx = canvas.getContext("2d")!;
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  try {
    return use(ctx, canvas);
  } finally {
    ctx.restore();
    spare.push(canvas);
    if (spare.length > 8) spare.shift();
  }
}

/** Draws on a layer that lines up with `ctx`, then hands the finished layer to `use`. */
export function onLayer(ctx: Ctx, draw: (layer: Ctx) => void, use: (layer: Surface) => void) {
  borrowCanvas(ctx, ctx.canvas, (layer, canvas) => {
    layer.setTransform(ctx.getTransform());
    draw(layer);
    use(canvas);
  });
}

/** Copies a layer back, pixel for pixel, whatever the current transform is. */
export function stamp(
  ctx: Ctx,
  layer: Surface,
  alpha = 1,
  operation: GlobalCompositeOperation = "source-over",
) {
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = operation;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

export type Source = {
  image: CanvasImageSource;
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Draws a blurred picture into a box centred on the origin. The blur runs on a small copy, so its
 * cost does not grow with the radius or the canvas.
 */
export function drawBlurred(ctx: Ctx, from: Source, width: number, height: number, blur: number) {
  // Three pixels of blur on the small copy is enough to hide that it is small.
  const shrink = Math.max(1, blur / 3);
  const w = Math.max(1, Math.round(width / shrink));
  const h = Math.max(1, Math.round(height / shrink));
  const sigma = blur / shrink;
  const margin = Math.ceil(sigma * 3);
  const size = { width: w + 2 * margin, height: h + 2 * margin };
  borrowCanvas(ctx, size, (sharp, sharpCanvas) => {
    sharp.imageSmoothingQuality = "high";
    sharp.drawImage(from.image, from.x, from.y, from.width, from.height, margin, margin, w, h);
    // Stretch the outermost pixels into the margin, so the edges do not fade to nothing.
    const [W, H] = [size.width, size.height];
    sharp.drawImage(sharpCanvas, margin, margin, 1, h, 0, margin, margin, h);
    sharp.drawImage(sharpCanvas, margin + w - 1, margin, 1, h, margin + w, margin, margin, h);
    sharp.drawImage(sharpCanvas, 0, margin, W, 1, 0, 0, W, margin);
    sharp.drawImage(sharpCanvas, 0, margin + h - 1, W, 1, 0, margin + h, W, H - margin - h);
    borrowCanvas(ctx, size, (soft, softCanvas) => {
      if (hasFilters(soft)) {
        soft.filter = `blur(${sigma}px)`;
        soft.drawImage(sharpCanvas, 0, 0);
      } else {
        blurByAveraging(soft, sharpCanvas, sigma);
      }
      ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(softCanvas, margin, margin, w, h, -width / 2, -height / 2, width, height);
    });
  });
}

/** Some browsers have no canvas filters. */
export const hasFilters = (ctx: Ctx) => "filter" in ctx;

/** Averages shifted copies of the picture, which looks close to a real blur. */
function blurByAveraging(ctx: Ctx, picture: Surface, sigma: number) {
  let count = 0;
  for (const ring of [0, 0.7, 1.4, 2.1]) {
    const steps = ring === 0 ? 1 : 8;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * 2 * Math.PI + ring;
      count++;
      ctx.globalAlpha = 1 / count;
      ctx.drawImage(picture, Math.cos(angle) * ring * sigma, Math.sin(angle) * ring * sigma);
    }
  }
}
