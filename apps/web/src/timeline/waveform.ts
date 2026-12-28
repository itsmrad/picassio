export interface Wave {
  peaks: Uint8Array;
  width: number;
  height: number;
  /** Position in `peaks` for a distance from the left edge of the canvas. */
  bucketAt(px: number): number;
  /** How far the canvas starts into a longer picture. Keeps bars still while it scrolls. */
  left?: number;
  gain?: number;
}

const BAR_PX = 3;
/** Below 1, quiet sound looks larger. Music under a voice would be a flat line otherwise. */
const CURVE = 0.6;

/** Draws sound as mirrored bars in the current fill colour. Each bar is the loudest sample in it. */
export function drawWaveform(ctx: CanvasRenderingContext2D, wave: Wave) {
  const { peaks, width, height, bucketAt, left = 0, gain = 1 } = wave;
  for (let bar = Math.floor(left / BAR_PX); bar * BAR_PX < left + width; bar++) {
    const x = bar * BAR_PX - left;
    const from = Math.max(0, Math.floor(bucketAt(x)));
    const to = Math.max(from + 1, Math.floor(bucketAt(x + BAR_PX)));
    let loudest = 0;
    for (let i = from; i < to; i++) loudest = Math.max(loudest, peaks[i] ?? 0);
    const size = Math.max(1, Math.min(1, (loudest / 255) * gain) ** CURVE * height);
    ctx.fillRect(x, (height - size) / 2, BAR_PX - 1, size);
  }
}
