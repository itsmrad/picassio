import { spawn } from "node:child_process";
import { AppError } from "./errors.ts";

/** Runs FFmpeg on local files only, and returns what it wrote to standard output. */
export async function ffmpeg(
  path: string,
  args: string[],
  options: { input?: Uint8Array; signal?: AbortSignal } = {},
): Promise<Buffer> {
  const limits = ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-threads", "4"];
  const child = spawn(path, [...limits, "-y", ...args], {
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(600_000)])
      : AbortSignal.timeout(600_000),
  });
  const out: Buffer[] = [];
  let problem = "";
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => {
    problem = (problem + chunk).slice(-2000);
  });
  // FFmpeg may stop reading early; the exit code says whether that mattered.
  child.stdin.on("error", () => {});
  child.stdin.end(options.input);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  if (code !== 0) {
    throw new AppError(422, "unreadable", "This file could not be read. It may be damaged.", {
      cause: problem,
    });
  }
  return Buffer.concat(out);
}
