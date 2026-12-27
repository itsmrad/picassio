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

const VIDEO_COLOURS = "out_color_matrix=bt709:out_range=tv";

/** Filters that turn a decoded frame into an upright one of this size. */
function upright(video: VideoInfo, { width, height }: Size, output: string) {
  // Transparency is dropped here, for the preview copy and the export alike.
  if (video.hdr) {
    return [`scale=${width}:${height}`, ...TO_SDR, `scale=${output}`, "setsar=1"].join(",");
  }
  const from = video.assumeMatrix ? `:in_color_matrix=${video.assumeMatrix}` : "";
  return `scale=${width}:${height}${from}:${output},setsar=1`;
}

/**
 * Turns uneven frames into a steady rate, beginning with frame `first`. The preview copy and the
 * export both use this, so frame n is the same picture in both.
 */
export const steady = (video: VideoInfo, first = 0) =>
  `fps=${video.rate}:start_time=${first / video.fps}`;

/** For players and thumbnails: ordinary HD video colours. */
export const normalise = (video: VideoInfo, size: Size) =>
  `${upright(video, size, VIDEO_COLOURS)},format=yuv420p`;

/** For drawing: RGBA pixels. */
export const drawable = (video: VideoInfo, size: Size) =>
  `${upright(video, size, "flags=bicubic+accurate_rnd+full_chroma_int")},format=rgba`;
