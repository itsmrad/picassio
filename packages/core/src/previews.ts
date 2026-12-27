/**
 * How the server's preview files are laid out, for the code that makes them and the code that
 * draws them.
 */

/**
 * Waveform file (`peaks`): one byte per bucket, `PEAKS_PER_SECOND` buckets for each second of sound,
 * starting at 0. A byte is the loudest sample in its bucket, from 0 (silence) to 255 (full scale).
 */
export const PEAKS_PER_SECOND = 100;

const STRIP_HEIGHT = 80;
const MAX_STRIP_TILES = 120;
/** Browsers draw images up to 16384 pixels wide everywhere. */
const MAX_STRIP_WIDTH = 16_000;

/**
 * Filmstrip file (`strip`): one row of `tiles` frames, left to right. Tile `i` shows the frame at
 * `(i + 0.5) * tileMs`.
 */
export function stripLayout(media: { durationMs: number; width: number; height: number }) {
  const ratio = Math.min(8, Math.max(1 / 8, media.width / media.height));
  const tileWidth = 2 * Math.round((STRIP_HEIGHT * ratio) / 2);
  const most = Math.min(MAX_STRIP_TILES, Math.floor(MAX_STRIP_WIDTH / tileWidth));
  const tiles = Math.min(most, Math.max(1, Math.ceil(media.durationMs / 1000)));
  return { tiles, tileWidth, tileHeight: STRIP_HEIGHT, tileMs: media.durationMs / tiles };
}

/**
 * The frame of a source that shows at `sourceMs`, counted from 0. Clip edges are rounded to whole
 * milliseconds, so two of them can be up to 1 ms off; without that slack a cut shows the frame before.
 */
export const sourceFrameAt = (sourceMs: number, fps: number) =>
  Math.max(0, Math.floor(((sourceMs + 1) * fps) / 1000));
