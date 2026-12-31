import { randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { hashOf } from "../assets/service.ts";
import { saveTo } from "../download.ts";
import { AppError } from "../errors.ts";

export interface WantedFile {
  url: string;
  /** Where it goes in the folder. */
  path: string;
  size: number;
  sha256: string;
}
interface Options {
  /** Such as "speech model", for the person who waits. */
  what: string;
  signal: AbortSignal;
  say?: (message: string, done?: number) => void;
}

/** Read and found right since this process began, so that not every line reads 160 MB again. */
const checked = new Set<string>();

const DOWNLOAD_MS = 900_000;

/** Downloads what is not in the folder yet, or not what we expect. */
export async function fetchFiles(
  folder: string,
  files: WantedFile[],
  { what, signal, say }: Options,
) {
  const all = files.reduce((sum, { size }) => sum + size, 0);
  const megabytes = `${Math.ceil(all / 1e7) * 10} MB`;
  let have = 0;
  for (const file of files) {
    const path = join(folder, file.path);
    const known = `${path} ${file.sha256}`;
    const isRight = async () =>
      (await hashOf(createReadStream(path)).catch(() => null)) === file.sha256;
    if (checked.has(known) ? existsSync(path) : await isRight()) {
      checked.add(known);
      have += file.size;
      continue;
    }
    const tell = () => say?.(`Downloading the free ${what} (${megabytes}, only once)`, have / all);
    tell();
    const both = AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)]);
    const answer = await fetch(file.url, { signal: both }).catch(() => null);
    signal.throwIfAborted();
    if (!answer?.ok) {
      const message = `The ${what} could not be downloaded. Try again.`;
      throw new AppError(502, "unavailable", message);
    }
    const count = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, out) {
        have += chunk.length;
        tell();
        out.enqueue(chunk);
      },
    });
    const response = new Response(answer.body?.pipeThrough(count));
    await mkdir(dirname(path), { recursive: true });
    // Moved into place only when it is complete and right.
    const part = `${path}.${randomUUID()}`;
    try {
      await saveTo(part, response, { most: file.size, signal: both });
      if ((await hashOf(createReadStream(part))) !== file.sha256) {
        const message = `Something else arrived instead of the ${what}. Check this server's internet connection, then try again.`;
        throw new AppError(502, "wrong_file", message);
      }
      await rename(part, path);
    } finally {
      await rm(part, { force: true });
    }
  }
}
