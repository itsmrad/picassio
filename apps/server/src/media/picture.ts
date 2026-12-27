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

/**
 * Filters that turn any video into upright BT.709 pictures at its steady rate, from time 0. The
 * preview copy and the export both use this, so frame n is the same picture in both.
 */
export function normalise(video: VideoInfo, { width, height }: Size): string {
  // Transparency is dropped here, in both places alike.
  const steady = `fps=${video.rate}:start_time=0`;
  if (video.hdr) {
    return [
      steady,
      `zscale=w=${width}:h=${height}:t=linear:npl=203`,
      "format=gbrpf32le",
      "zscale=p=bt709",
      "tonemap=mobius:desat=0",
      "zscale=t=bt709:m=bt709:r=tv",
      "setsar=1",
      "format=yuv420p",
    ].join(",");
  }
  const from = video.assumeMatrix ? `:in_color_matrix=${video.assumeMatrix}` : "";
  return `${steady},scale=${width}:${height}${from}:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p`;
}
