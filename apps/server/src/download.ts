import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { AppError, PlainError } from "./errors.ts";

/** Writes a download to a file. When it fails, nothing is left there. */
export async function saveTo(
  path: string,
  { body }: Response,
  { most, signal }: { most: number; signal: AbortSignal },
) {
  let room = most;
  const count = new Transform({
    transform(chunk: Buffer, _, done) {
      room -= chunk.length;
      done(room < 0 ? new AppError(413, "too_large", "The file is too large.") : null, chunk);
    },
  });
  try {
    const from = body ? Readable.fromWeb(body as ReadableStream) : Readable.from([]);
    await pipeline(from, count, createWriteStream(path), { signal });
  } catch (error) {
    await rm(path, { force: true });
    if (error instanceof AppError) throw error;
    const full = (error as NodeJS.ErrnoException).code === "ENOSPC";
    throw new PlainError(
      full
        ? "The server has run out of disk space. Try again later."
        : "The download was cut off. Try again.",
      { cause: error },
    );
  }
}
