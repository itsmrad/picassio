import type { VideoInfo } from "./info.ts";

export interface Size {
  width: number;
  height: number;
}

/** Marks encoded video as normal HD colour, so that every player shows it the same. */
export const BT709 = ["-colorspace", "bt709", "-color_primaries", "bt709"].concat([
  "-color_trc",
  "bt709",
  "-color_range",
  "tv",
]);

const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));

/** Largest even size with the same shape within these limits. Never less than 2 pixels. */
export function shrink({ width, height }: Size, limit: { short?: number; long?: number }): Size {
  const { short = Number.POSITIVE_INFINITY, long = Number.POSITIVE_INFINITY } = limit;
  const scale = Math.min(1, short / Math.min(width, height), long / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** Brings high dynamic range into the normal range. White on paper stays white; highlights roll off. */
const TO_SDR = [
  "zscale=t=linear:npl=203",
  "format=gbrpf32le",
  "zscale=p=bt709",
  "tonemap=mobius:desat=0",
  "zscale=t=bt709:m=bt709:r=tv",
];

/**
 * Turns uneven frames into a steady rate, from time 0. The preview copy and the export both use
 * this, so frame n is the same picture in both. It comes after `normalise`: a file with minutes
 * between two pictures repeats one thousands of times at once, which has to be free.
 */
export const steady = (video: VideoInfo) => `fps=${video.rate}:start_time=0`;

/** Turns any decoded frame into an upright one of this size, in ordinary HD video colours. */
export function normalise(video: VideoInfo, { width, height }: Size): string {
  // Transparency is dropped here.
  const end = "setsar=1,format=yuv420p";
  if (video.hdr) {
    const { transfer, primaries, matrix, range } = video.hdr;
    const labels = `color_trc=${transfer}:color_primaries=${primaries}:colorspace=${matrix}:range=${range}`;
    return [`setparams=${labels}`, `scale=${width}:${height}`, ...TO_SDR, end].join(",");
  }
  const from = video.assumeMatrix ? `setparams=colorspace=${video.assumeMatrix},` : "";
  return `${from}scale=${width}:${height}:out_color_matrix=bt709:out_range=tv,${end}`;
}
