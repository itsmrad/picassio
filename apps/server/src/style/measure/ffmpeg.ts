import { spawn } from "node:child_process";
import type { Readable } from "node:stream";

/** Runs FFmpeg and FFprobe on a local file. Nothing here opens a network address. */

export interface Tools {
  ffmpeg: string;
  ffprobe: string;
}
const LOCAL_ONLY = ["-protocol_whitelist", "file,pipe"];
export const localInput = (path: string) => [...LOCAL_ONLY, "-i", path];

interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  input?: Buffer;
  /** Called with stdout, and with the extra pipe 3 if `extraPipe` is set. */
  read?: (stdout: Readable, extra: Readable | null) => Promise<void>;
  extraPipe?: boolean;
}

/** Resolves with what the program printed. Rejects with its last words if it fails. */
export async function run(program: string, args: string[], options: RunOptions = {}) {
  const child = spawn(program, args, {
    signal: options.signal,
    timeout: options.timeoutMs ?? 10 * 60_000,
    stdio: ["pipe", "pipe", "pipe", options.extraPipe ? "pipe" : "ignore"],
  });
  child.stdin!.on("error", () => {});
  child.stdin!.end(options.input);
  let stderr = "";
  child.stderr!.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk).slice(-200_000);
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(stderr.trim().split("\n").at(-1) || `${program} stopped (${code}).`)),
    );
  });
  const chunks: Buffer[] = [];
  const extra = (child.stdio[3] as Readable | null) ?? null;
  const reading = options.read
    ? options.read(child.stdout!, extra)
    : (async () => {
        for await (const chunk of child.stdout!) chunks.push(chunk as Buffer);
      })();
  await Promise.all([exited, reading]);
  return { stdout: Buffer.concat(chunks), stderr };
}

/** Cuts a byte stream into pieces of exactly `size` bytes. The piece is reused between calls. */
export async function eachPiece(
  stream: Readable,
  size: number,
  use: (piece: Buffer, index: number) => void,
) {
  const piece = Buffer.allocUnsafe(size);
  let filled = 0;
  let index = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let from = 0;
    while (from < chunk.length) {
      const n = Math.min(size - filled, chunk.length - from);
      chunk.copy(piece, filled, from, from + n);
      filled += n;
      from += n;
      if (filled === size) {
        use(piece, index++);
        filled = 0;
      }
    }
  }
}

export interface MediaInfo {
  durationMs: number;
  /** As shown on screen, after rotation. */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export async function probe(tools: Tools, path: string, signal?: AbortSignal): Promise<MediaInfo> {
  const { stdout } = await run(
    tools.ffprobe,
    ["-v", "error", ...LOCAL_ONLY, "-show_streams", "-show_format", "-of", "json", path],
    { signal, timeoutMs: 30_000 },
  );
  const info = JSON.parse(stdout.toString()) as {
    streams: Array<Record<string, unknown> & { side_data_list?: Array<{ rotation?: number }> }>;
    format: { duration?: string };
  };
  const video = info.streams.find(
    (s) =>
      s.codec_type === "video" &&
      !(s.disposition as { attached_pic?: number } | undefined)?.attached_pic,
  );
  if (!video) throw new Error("This file has no video in it.");
  const [n, d] = String(video.avg_frame_rate ?? "0/1")
    .split("/")
    .map(Number);
  const turned = (video.side_data_list ?? []).some((s) => Math.abs(s.rotation ?? 0) % 180 === 90);
  const [width, height] = [Number(video.width), Number(video.height)];
  return {
    durationMs: Math.round(Number(info.format.duration ?? video.duration ?? 0) * 1000),
    width: turned ? height : width,
    height: turned ? width : height,
    fps: n && d ? n / d : 30,
    hasAudio: info.streams.some((s) => s.codec_type === "audio"),
  };
}
