import { AppError } from "../errors.ts";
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
    throw new Error("This file could not be prepared. Try again.", { cause });
  }
}
