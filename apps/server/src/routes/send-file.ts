import { Readable } from "node:stream";
import type { Context } from "hono";
import type { Storage } from "../storage.ts";

/** Streams a stored file. Players ask for ranges, so that seeking does not load everything. */
export function sendFile(
  c: Context,
  storage: Pick<Storage, "read">,
  key: string,
  size: number,
  headers: Record<string, string>,
): Response {
  const range = parseRange(c.req.header("range"), size);
  if (range === "invalid") return c.body(null, 416, { "content-range": `bytes */${size}` });
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const all: Record<string, string> = {
    ...headers,
    "accept-ranges": "bytes",
    "content-length": String(end - start + 1),
    ...(range && { "content-range": `bytes ${start}-${end}/${size}` }),
  };
  if (c.req.method === "HEAD") return c.body(null, 200, all);
  const stream = storage.read(key, range ?? undefined);
  c.req.raw.signal.addEventListener("abort", () => stream.destroy());
  return c.body(Readable.toWeb(stream) as unknown as ReadableStream, range ? 206 : 200, all);
}

export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null | "invalid" {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end || start >= size ? "invalid" : { start, end };
}
