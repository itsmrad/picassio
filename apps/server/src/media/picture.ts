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

/** Largest even size with the same shape whose shorter side is at most `shortSide`. */
export function shrink({ width, height }: Size, shortSide: number): Size {
  const scale = Math.min(1, shortSide / Math.min(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** Brings high dynamic range into the normal range. White on paper stays white; highlights roll off. */
const TO_SDR = [
  "zscale=t=linear:npl=203",
  "format=gbrpf32le",
  "zscale=p=bt709",
  "tonemap=mobius:desat=0",
  "zscale=t=bt709:m=bt709:r=tv",
  "format=yuv420p",
];

/**
 * Filters that turn any video into upright pictures at its steady rate, beginning with frame
 * `first`. The preview copy and the export both use this, so frame n is the same picture in both.
 */
function steadyPictures(video: VideoInfo, { width, height }: Size, first: number, output: string) {
  // Transparency is dropped here, in both places alike.
  const steady = `fps=${video.rate}:start_time=${first / video.fps}`;
  if (video.hdr) {
    const size = `scale=${width}:${height}`;
    return [steady, size, ...TO_SDR, `scale=${output}`, "setsar=1"].join(",");
  }
  const from = video.assumeMatrix ? `:in_color_matrix=${video.assumeMatrix}` : "";
  return `${steady},scale=${width}:${height}${from}:${output},setsar=1`;
}

/** For players: ordinary HD video colours, from time 0. */
export const normalise = (video: VideoInfo, size: Size) =>
  `${steadyPictures(video, size, 0, "out_color_matrix=bt709:out_range=tv")},format=yuv420p`;

/** For drawing: RGBA pixels. */
export const drawable = (video: VideoInfo, size: Size, first: number) =>
  `${steadyPictures(video, size, first, "flags=bicubic+accurate_rnd+full_chroma_int")},format=rgba`;
