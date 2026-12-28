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

const drawn: Surface[] = [];
const readable: Surface[] = [];

/**
 * Lends a clear canvas for the length of `use`. Creating one per frame would be slow. With `reads`
 * its pixels lie in ordinary memory, where code can get at them quickly.
 */
export function borrowCanvas<T>(
  like: Ctx,
  size: Size,
  use: (ctx: Ctx, canvas: Surface) => T,
  reads = false,
): T {
  const spare = reads ? readable : drawn;
  const index = spare.findIndex((c) => c.width === size.width && c.height === size.height);
  const canvas = index >= 0 ? spare.splice(index, 1)[0]! : newCanvas(like, size.width, size.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: reads })!;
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

/** The same with a layer just large enough for a box. What is drawn outside the box is lost. */
export function onSmallLayer(
  ctx: Ctx,
  box: { x: number; y: number; width: number; height: number },
  draw: (layer: Ctx) => void,
  use: (layer: Surface, x: number, y: number) => void,
) {
  const { a, b, c, d, e, f } = ctx.getTransform();
  const corners = [0, 1, 2, 3].map((i) => {
    const x = box.x + (i & 1 ? box.width : 0);
    const y = box.y + (i & 2 ? box.height : 0);
    return [a * x + c * y + e, b * x + d * y + f] as const;
  });
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  // Whole pixels, so that letters look the same as without a layer.
  const left = Math.max(0, Math.floor(Math.min(...xs)));
  const top = Math.max(0, Math.floor(Math.min(...ys)));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs)));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys)));
  if (right <= left || bottom <= top) return;
  // Few different sizes, so that the next frame can use the same canvas.
  const upTo = (n: number) => Math.ceil(n / 128) * 128;
  const size = { width: upTo(right - left), height: upTo(bottom - top) };
  borrowCanvas(ctx, size, (layer, canvas) => {
    layer.setTransform(a, b, c, d, e - left, f - top);
    draw(layer);
    use(canvas, left, top);
  });
}

/** Copies a layer back, pixel for pixel, whatever the current transform is. */
export function stamp(
  ctx: Ctx,
  layer: Surface,
  alpha = 1,
  operation: GlobalCompositeOperation = "source-over",
  x = 0,
  y = 0,
) {
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = operation;
  ctx.drawImage(layer, x, y);
  ctx.restore();
}

/** Canvas pixels per unit of the current transform. */
export function scaleOf(ctx: Ctx): number {
  const { a, b } = ctx.getTransform();
  return Math.hypot(a, b);
}

/**
 * Smoothing for a picture drawn at `ratio` times its size. The better kind starts to read a smaller
 * copy just under 0.72. Above that both look the same, but the better kind takes twice as long, and
 * switching lower would make a slow zoom jump in sharpness.
 */
export const smoothingFor = (ratio: number): ImageSmoothingQuality =>
  ratio < 0.72 ? "medium" : "low";

export type Source = {
  image: CanvasImageSource;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Draws the chosen part of a picture into a box. */
export function drawPart(ctx: Ctx, from: Source, x: number, y: number, w: number, h: number) {
  const { image } = from;
  const isFrame = "VideoFrame" in globalThis && image instanceof VideoFrame;
  if (!isFrame || (from.width === image.displayWidth && from.height === image.displayHeight)) {
    ctx.drawImage(image, from.x, from.y, from.width, from.height, x, y, w, h);
    return;
  }
  // WebKit draws all of a video frame, whatever part it is asked for. So place all of it, and let
  // only that part show.
  const [scaleX, scaleY] = [w / from.width, h / from.height];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(
    image,
    x - from.x * scaleX,
    y - from.y * scaleY,
    image.displayWidth * scaleX,
    image.displayHeight * scaleY,
  );
  ctx.restore();
}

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
    sharp.imageSmoothingQuality = smoothingFor(w / from.width);
    drawPart(sharp, from, margin, margin, w, h);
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
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(softCanvas, margin, margin, w, h, -width / 2, -height / 2, width, height);
    });
  });
}

/** Some browsers have no canvas filters. */
export const hasFilters = (ctx: Ctx) => "filter" in ctx;

/**
 * Mixes two shifted copies of the picture half and half, again and again, which comes close to a
 * real blur. Few, strong mixes: many faint ones would each round down and darken the picture.
 */
function blurByAveraging(ctx: Ctx, picture: Surface, sigma: number) {
  borrowCanvas(ctx, picture, (spareCtx, spareCanvas) => {
    let from = picture;
    let [to, next] = [spareCtx, ctx];
    // The squares add up to 4, which makes the whole as wide as a blur of `sigma`.
    for (const shift of [1.5, 1, 0.75, 0.43]) {
      const half = (shift * sigma) / 2;
      for (const [x, y] of [[half, 0] as const, [0, half] as const]) {
        to.clearRect(0, 0, picture.width, picture.height);
        to.globalCompositeOperation = "lighter";
        // Two halves that add up to exactly one in 8-bit colour, or the picture would get brighter.
        to.globalAlpha = 128 / 255;
        to.drawImage(from, x, y);
        to.globalAlpha = 127 / 255;
        to.drawImage(from, -x, -y);
        from = to === ctx ? (ctx.canvas as Surface) : spareCanvas;
        [to, next] = [next, to];
      }
    }
  });
}
