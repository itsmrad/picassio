import { spawn } from "node:child_process";
import { setPriority } from "node:os";
import type { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Config } from "../env.ts";
import { type MediaInfo, readProbe } from "./info.ts";

/** What a person may upload. Playlists, which could name other files, are not here. */
const UPLOAD_FORMATS =
  "mov,mp4,m4a,matroska,webm,mp3,aac,wav,ogg,flac,gif,image2,jpeg_pipe,jpeg_mpf,png_pipe,webp_pipe,webp_anim";
/** A tiny file can claim a huge picture. Decoders refuse anything larger than this. */
const MAX_PIXELS = 120_000_000;
const MINUTE = 60_000;

export class FfmpegError extends Error {
  override name = "FfmpegError";
}

export interface RunOptions {
  signal?: AbortSignal;
  /** The process is killed after this long. */
  timeoutMs?: number;
  /** Called about twice a second with the length of output written so far. */
  onProgress?: (doneMs: number) => void;
  /** Feeds standard input (`pipe:0`). */
  write?: (stdin: Writable) => Promise<void>;
  /** Reads standard output (`pipe:1`). Without it, output is returned as a buffer. */
  read?: (stdout: Readable) => Promise<void>;
}

export interface Output {
  /** The next `bytes` bytes, fewer at the end, then null. */
  read(bytes: number): Promise<Buffer | null>;
  close(): Promise<void>;
}

export interface Range {
  startMs: number;
  endMs: number;
}

/**
 * The only place that starts FFmpeg. There is never a shell, inputs can only be local files or
 * pipes, and the process sees none of this server's secrets.
 */
export class Ffmpeg {
  private readonly ffmpeg: string;
  private readonly ffprobe: string;

  constructor(config: Pick<Config, "FFMPEG_PATH" | "FFPROBE_PATH">) {
    this.ffmpeg = config.FFMPEG_PATH;
    this.ffprobe = config.FFPROBE_PATH;
  }

  /** Runs FFmpeg with these arguments. Safety options are added to every `-i`. */
  async run(args: string[], options: RunOptions = {}): Promise<{ stdout: Buffer; log: string }> {
    const common = ["-hide_banner", "-y", "-loglevel", "level+info", "-nostats"];
    if (!options.write) common.push("-nostdin");
    if (options.onProgress) common.push("-progress", "pipe:3");
    return start(this.ffmpeg, [...common, ...guardInputs(args)], options);
  }

  /**
   * Starts FFmpeg and hands out its output (`pipe:1`) in pieces of the size asked for. FFmpeg waits
   * while nobody reads. Always `close` it.
   */
  open(args: string[], signal: AbortSignal): Output {
    const closing = new AbortController();
    let stdout: Readable | undefined;
    const done = this.run(args, {
      signal: AbortSignal.any([signal, closing.signal]),
      timeoutMs: 24 * 60 * MINUTE,
      read: async (stream) => {
        stdout = stream;
        await finished(stream);
      },
    });
    done.catch(() => {});
    return {
      read: async (bytes) => {
        while (stdout && !stdout.readableEnded && !stdout.destroyed) {
          const piece: Buffer | null = stdout.read(bytes);
          if (piece) return piece;
          await change(stdout);
        }
        await done;
        return null;
      },
      close: async () => {
        closing.abort();
        await done.catch(() => {});
      },
    };
  }

  async probe(path: string, options: { signal?: AbortSignal } = {}): Promise<MediaInfo> {
    const read = async (...entries: string[]) => {
      const { stdout, log } = await start(
        this.ffprobe,
        ["-v", "level+error", ...guardInputs(["-of", "json", ...entries, "-i", path])],
        { ...options, timeoutMs: MINUTE },
      );
      // Not an error to ffprobe, which then reports a picture without a size.
      if (log.includes("Invalid image size")) throw new FfmpegError("Invalid image size");
      return JSON.parse(stdout.toString());
    };
    const file = await read("-show_format", "-show_streams");
    // Photos keep their rotation with the frame, and only counting tells if a GIF moves.
    const picture = file.streams?.some((s: { codec_name?: string }) =>
      ["mjpeg", "png", "webp", "gif", "av1"].includes(s.codec_name ?? ""),
    );
    const first = picture
      ? await read("-select_streams", "v:0", "-show_frames", "-read_intervals", "%+#2")
      : null;
    const info = readProbe(file, first?.frames ?? []);
    // Sound files often state a wrong length, and browser recordings none. Copying is quick.
    if (info.kind === "audio" || (info.kind === "video" && !info.durationMs)) {
      info.durationMs = await this.measureDuration(path, options.signal);
    }
    return info;
  }

  private async measureDuration(path: string, signal?: AbortSignal) {
    let length = 0;
    await this.run(["-i", path, "-map", "0:V?", "-map", "0:a?", "-c", "copy", "-f", "null", "-"], {
      signal,
      timeoutMs: 10 * MINUTE,
      onProgress: (ms) => {
        length = ms;
      },
    });
    return Math.round(length);
  }

  /** Writes the sound, or a part of it, to `to`. The extension picks the type: .wav, .flac, .mp3 */
  async extractAudio(
    path: string,
    options: {
      to: string;
      rate: number;
      channels: number;
      startMs?: number;
      durationMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    const { to, rate, channels, startMs, durationMs, signal } = options;
    const range = [
      ...(startMs ? ["-ss", seconds(startMs)] : []),
      ...(durationMs ? ["-t", seconds(durationMs)] : []),
    ];
    const shape = ["-ac", String(channels), "-ar", String(rate)];
    await this.run([...range, "-i", path, "-map", "0:a:0", ...shape, "-af", FROM_ZERO, to], {
      signal,
      timeoutMs: 30 * MINUTE,
    });
  }

  /** Quiet stretches of at least `minMs`. */
  async detectSilence(
    path: string,
    options: { noiseDb?: number; minMs?: number; signal?: AbortSignal } = {},
  ): Promise<Range[]> {
    const { noiseDb = -35, minMs = 400, signal } = options;
    const detect = `silencedetect=noise=${noiseDb}dB:duration=${minMs / 1000}`;
    const { log } = await this.run(
      ["-i", path, "-map", "0:a:0", "-af", `${FROM_ZERO},${detect}`, "-f", "null", "-"],
      { signal, timeoutMs: 30 * MINUTE },
    );
    const times = (name: string) =>
      [...log.matchAll(new RegExp(`silence_${name}: (-?[\\d.]+)`, "g"))].map((m) =>
        Math.max(0, Math.round(Number(m[1]) * 1000)),
      );
    const ends = times("end");
    return times("start").flatMap((startMs, i) =>
      ends[i] === undefined ? [] : [{ startMs, endMs: ends[i] }],
    );
  }

  /** Times where a new shot begins. Finds hard cuts, not slow fades. */
  async detectShots(
    path: string,
    options: { threshold?: number; signal?: AbortSignal } = {},
  ): Promise<number[]> {
    const { threshold = 10, signal } = options;
    const { log } = await this.run(
      ["-i", path, "-map", "0:V:0", "-vf", `scale=320:-2,scdet=t=${threshold}`, "-f", "null", "-"],
      { signal, timeoutMs: 30 * MINUTE },
    );
    return [...log.matchAll(/lavfi\.scd\.time: ([\d.]+)/g)].map((m) =>
      Math.round(Number(m[1]) * 1000),
    );
  }

  /** JPEG pictures of the video at these times, for models that look at it. */
  async sampleFrames(
    path: string,
    options: { timesMs: number[]; width?: number; signal?: AbortSignal },
  ): Promise<Buffer[]> {
    const { timesMs, width = 768, signal } = options;
    const frames: Buffer[] = [];
    for (const time of timesMs) {
      const { stdout } = await this.run(
        ["-ss", seconds(time), "-i", path, "-map", "0:V:0", "-frames:v", "1"].concat(
          ["-vf", `scale='min(${width},iw)':-2,${TO_JPEG}`, "-c:v", "mjpeg", "-q:v", "4"],
          ["-f", "image2pipe", "pipe:1"],
        ),
        { signal, timeoutMs: MINUTE },
      );
      if (!stdout.length) throw new FfmpegError(`The video has no picture at ${time} ms.`);
      frames.push(stdout);
    }
    return frames;
  }

  /** Loudness of the whole file. `lufs` is -Infinity for silence. */
  async loudness(path: string, options: { signal?: AbortSignal } = {}) {
    const { log } = await this.run(["-i", path, "-map", "0:a:0", "-af", METER, "-f", "null", "-"], {
      ...options,
      timeoutMs: 30 * MINUTE,
    });
    return readMeter(log);
  }
}

/** Measures sound that passes through it. `readMeter` finds the result in the log. */
export const METER = "ebur128=peak=true:framelog=quiet";

export interface Loudness {
  lufs: number;
  truePeakDb: number;
  rangeLu: number;
}

export function readMeter(log: string): Loudness {
  const summary = log.slice(log.lastIndexOf("Summary:"));
  const value = (pattern: RegExp) => {
    const text = summary.match(pattern)?.[1];
    return !text || text.includes("inf") ? Number.NEGATIVE_INFINITY : Number(text);
  };
  const lufs = value(/I:\s+(\S+) LUFS/);
  return {
    // The meter reports silence as its lowest reading.
    lufs: lufs <= -70 ? Number.NEGATIVE_INFINITY : lufs,
    truePeakDb: value(/Peak:\s+(\S+) dBFS/),
    rangeLu: value(/LRA:\s+(\S+) LU/),
  };
}

/** Sound that starts late, or has holes, gets silence there, so that it stays with the picture. */
export const FROM_ZERO = "aresample=async=1:first_pts=0";

/** Last filter before a JPEG, which has its own colour rules: full range, BT.601. */
export const TO_JPEG = "scale=out_range=pc:out_color_matrix=bt601,format=yuv420p";

export const seconds = (ms: number) => (ms / 1000).toFixed(6);

/**
 * Limits what an input may open. Uploads may only be formats we accept. An input with its own `-f`
 * is one we made, so only the protocol is limited.
 */
export function guardInputs(args: string[]): string[] {
  let ours = false;
  return args.flatMap((arg) => {
    if (arg === "-f") ours = true;
    if (arg !== "-i") return [arg];
    const formats = ours ? [] : ["-format_whitelist", UPLOAD_FORMATS];
    ours = false;
    return [
      "-protocol_whitelist",
      "file,pipe",
      "-max_pixels",
      String(MAX_PIXELS),
      ...formats,
      "-i",
    ];
  });
}

async function start(program: string, args: string[], options: RunOptions) {
  const { signal, timeoutMs = 10 * MINUTE, onProgress, write, read } = options;
  signal?.throwIfAborted();
  const child = spawn(program, args, {
    env: {},
    stdio: ["pipe", "pipe", "pipe", "pipe"],
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  });
  const kill = () => child.kill("SIGKILL");
  // Unread output would keep the pipe open after the process is gone.
  child.on("exit", (_code, killedBy) => {
    if (killedBy) child.stdout.destroy();
  });
  signal?.addEventListener("abort", kill);
  // Below the web server, which has to answer while media is processed.
  if (child.pid) ignoreErrors(() => setPriority(child.pid!, 10));

  let log = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    log = (log + text).slice(-1_000_000);
  });
  (child.stdio[3] as Readable).setEncoding("utf8").on("data", (text: string) => {
    const done = [...text.matchAll(/^out_time_us=(\d+)/gm)].at(-1);
    if (done) onProgress?.(Number(done[1]) / 1000);
  });
  // Ending early is normal for FFmpeg; the exit code says whether it was a failure.
  child.stdin.on("error", () => {});

  const stdout: Buffer[] = [];
  const closed = new Promise<void>((resolve, reject) => {
    child.on("error", (error) =>
      reject(new FfmpegError(`Could not start ${program}: ${error.message}`)),
    );
    child.on("close", (code, killedBy) => {
      if (code === 0) resolve();
      else if (killedBy) reject(new FfmpegError(`FFmpeg was stopped after ${timeoutMs / 1000} s.`));
      else reject(new FfmpegError(lastErrors(log) || `FFmpeg ended with code ${code}.`));
    });
  });
  try {
    const input = write ? write(child.stdin) : Promise.resolve(void child.stdin.end());
    if (!read) child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    // A failing reader or writer must not leave the process waiting for it forever.
    const pipes = Promise.all([input, read?.(child.stdout)]).catch(async (error) => {
      kill();
      await closed.catch(() => {});
      throw error;
    });
    await Promise.all([closed, pipes]);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", kill);
  }
  return { stdout: Buffer.concat(stdout), log };
}

/** Resolves when a stream has more to read, or has ended. */
const change = (stream: Readable) =>
  new Promise<void>((resolve) => {
    const events = ["readable", "end", "close"];
    const settle = () => {
      for (const event of events) stream.off(event, settle);
      resolve();
    };
    for (const event of events) stream.on(event, settle);
  });

function ignoreErrors(action: () => void) {
  try {
    action();
  } catch {
    // The process may have ended already.
  }
}

const lastErrors = (log: string) =>
  log
    .split("\n")
    .filter((line) => /\[(error|fatal|panic)\]/.test(line))
    .slice(-5)
    .join("\n");
