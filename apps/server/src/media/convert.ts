import { AppError, PlainError } from "../errors.ts";
import { type Ffmpeg, FfmpegError } from "./ffmpeg.ts";

/** Makes another file out of one that somebody uploaded, and says plainly when that fails. */
export async function convert(ffmpeg: Ffmpeg, args: string[], signal: AbortSignal) {
  try {
    return (await ffmpeg.run(args, { signal })).stdout;
  } catch (cause) {
    if (!(cause instanceof FfmpegError)) throw cause;
    if (cause.reason === "failed" || cause.reason === "no-memory") {
      const message = "This file could not be read. It may be damaged.";
      throw new AppError(422, "unreadable", message, { cause });
    }
    throw new PlainError("This file could not be prepared. Try again.", { cause });
  }
}

export const canBeSeeThrough = (mime: string) => ["image/png", "image/webp"].includes(mime);

/** Whether any part of a picture is. */
export async function isSeeThrough(
  ffmpeg: Ffmpeg,
  path: string,
  mime: string,
  signal: AbortSignal,
) {
  if (!canBeSeeThrough(mime)) return false;
  const lowest = "metadata=print:key=lavfi.signalstats.YMIN:file=-";
  const filter = `format=rgba,alphaextract,signalstats,${lowest}`;
  const args = ["-i", path, "-vf", filter, "-frames:v", "1", "-f", "null", "-"];
  const said = await convert(ffmpeg, args, signal);
  return !/YMIN=255\b/.test(said.toString());
}
