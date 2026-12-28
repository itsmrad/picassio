import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setPriority, totalmem } from "node:os";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Config } from "../env.ts";
import { type MediaInfo, readProbe } from "./info.ts";

/** What a person may upload. Playlists, which could name other files, are not here. */
const UPLOAD_FORMATS =
  "mov,mp4,m4a,matroska,webm,mp3,aac,wav,ogg,flac,gif,image2,jpeg_pipe,jpeg_mpf,png_pipe,webp_pipe,webp_anim";
/** A tiny file can claim a huge picture. Decoders refuse anything larger than this. */
const MAX_PIXELS = 120_000_000;
/** Every decoding thread keeps whole frames in memory, which adds up for 8K. */
const DECODER_THREADS = "8";
/** A film with many languages and fonts has fewer. Each can take a decoder of its own. */
const MAX_STREAMS = 200;
/** The largest picture we accept, at 8 bytes a pixel, needs 960 MB in one piece. */
const MAX_BLOCK_BYTES = 1_000_000_000;
/** Ordinary files need a few kB. A title inside a file can take gigabytes. */
const MAX_PROBE_BYTES = 32_000_000;
/** More than 8K video with bright colours needs. */
const MAX_MEMORY_BYTES = 8 * 1024 ** 3;
/** Starts a program with a limit on its memory. Every Linux has it, and macOS does not. */
const PRLIMIT = "/usr/bin/prlimit";
/** Silence is made in memory: about 20 minutes of stereo. A tiny file can ask for days of it. */
const MAX_SILENCE_BYTES = 500_000_000;
const GAP_FOUND = "Failed to compensate for timestamp";
const MINUTE = 60_000;

/**
 * `failed` and `gap` are about the file. The others are about this machine, so trying again can
 * help.
 */
export type FailureReason =
  "failed" | "gap" | "not-started" | "timed-out" | "killed" | "disk-full" | "no-memory";

export class FfmpegError extends Error {
  override name = "FfmpegError";
  readonly reason: FailureReason;
  constructor(message: string, reason: FailureReason = "failed") {
    super(message);
    this.reason = reason;
  }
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
  /** The process is killed when it returns more bytes than this. */
  maxBytes?: number;
}

export interface Output {
  /** Puts the next bytes in `into`. False when they end before it is full. */
  fill(into: Buffer): Promise<boolean>;
  close(): Promise<void>;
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

  private profiles: Promise<boolean> | undefined;

  /** Some builds, such as the one from Homebrew, cannot read colour profiles. */
  readsProfiles(): Promise<boolean> {
    this.profiles ??= this.run(["-filters"]).then(({ stdout }) => stdout.includes(" iccdetect "));
    return this.profiles;
  }

  /** Runs FFmpeg with these arguments. Safety options are added to every `-i`. */
  async run(args: string[], options: RunOptions = {}): Promise<{ stdout: Buffer; log: string }> {
    const common = ["-hide_banner", "-y", "-loglevel", "level+info", "-nostats"];
    if (!options.write) common.push("-nostdin");
    if (options.onProgress) common.push("-progress", "pipe:3");
    const fillsGaps = args.some((arg) => arg.includes("aresample=async=1"));
    common.push("-max_alloc", String(fillsGaps ? MAX_SILENCE_BYTES : MAX_BLOCK_BYTES));
    return start(this.ffmpeg, [...common, ...guardInputs(args)], options);
  }

  /**
   * Starts FFmpeg and hands out its output (`pipe:1`) piece by piece. FFmpeg waits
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
        // Without a lasting listener, a half-filled buffer wakes the reader again and again, and
        // the pipe never gets a turn to bring the rest.
        stream.on("readable", () => {});
        await finished(stream);
      },
    });
    done.catch(() => {});
    return {
      fill: async (into) => {
        let at = 0;
        while (stdout && !stdout.readableEnded && !stdout.destroyed) {
          const piece = stdout.read(Math.min(stdout.readableLength, into.length - at));
          if (piece) at += piece.copy(into, at);
          else await change(stdout);
          if (at === into.length) return true;
        }
        await done;
        return false;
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
        // One thread, because ffprobe starts a decoder for every track.
        ["-v", "level+error", "-max_alloc", String(MAX_BLOCK_BYTES)].concat(
          guardInputs(["-of", "json", ...entries, "-i", path], "1"),
        ),
        { ...options, timeoutMs: MINUTE, maxBytes: MAX_PROBE_BYTES },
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

  /**
   * From the earliest picture or sound to the latest, whatever the file states and in whatever order
   * it holds them. Reads the whole file.
   */
  async measureSpan(path: string, signal?: AbortSignal) {
    const units = new Map<string, number>();
    let first = Number.POSITIVE_INFINITY;
    let last = Number.NEGATIVE_INFINITY;
    const copy = ["-map", "0:V?", "-map", "0:a?", "-c", "copy", "-f", "framecrc", "pipe:1"];
    await this.run(["-i", path, ...copy], {
      signal,
      timeoutMs: 10 * MINUTE,
      read: async (stdout) => {
        for await (const line of createInterface({ input: stdout })) {
          // "#tb 0: 1/1000", then for each packet its track, two times, its length, and more.
          const [, track, a, b] = line.match(/^#tb (\d+): (\d+)\/(\d+)/) ?? [];
          if (track) units.set(track, (1000 * Number(a)) / Number(b));
          if (line.startsWith("#")) continue;
          const [index = "", , shownAt, lasts] = line.split(",").map((part) => part.trim());
          const unit = units.get(index) ?? Number.NaN;
          const start = Number(shownAt) * unit;
          const end = start + Number(lasts) * unit;
          if (!Number.isFinite(end)) continue;
          first = Math.min(first, start);
          last = Math.max(last, end);
        }
      },
    });
    return Math.max(0, last - first);
  }

  /** Loudness of the whole file. `lufs` is -Infinity for silence. */
  async loudness(path: string, options: Pick<RunOptions, "signal" | "timeoutMs"> = {}) {
    const { log } = await this.run(["-i", path, "-map", "0:a:0", "-af", METER, "-f", "null", "-"], {
      timeoutMs: 30 * MINUTE,
      ...options,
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

/** Goes before the filter that fills gaps, so that a gap costs the same memory in every file. */
export const plainSound = (channels: number) =>
  `aresample=48000:out_sample_fmt=s16${channels > 2 ? ":out_chlayout=stereo" : ""}`;

/** Last filter before a JPEG, which has its own colour rules: full range, BT.601. */
export const TO_JPEG = "scale=out_range=pc:out_color_matrix=bt601,format=yuv420p";

export const seconds = (ms: number) => (ms / 1000).toFixed(6);

/**
 * Limits what an input may open. Uploads may only be formats we accept. An input with its own `-f`
 * is one we made, so only the protocol is limited.
 */
export function guardInputs(args: string[], threads = DECODER_THREADS): string[] {
  let ours = false;
  return args.flatMap((arg) => {
    if (arg === "-f") ours = true;
    if (arg !== "-i") return [arg];
    const formats = ours ? [] : ["-format_whitelist", UPLOAD_FORMATS];
    ours = false;
    return ["-protocol_whitelist", "file,pipe", "-max_pixels", String(MAX_PIXELS)].concat(
      ["-max_streams", String(MAX_STREAMS), "-threads", threads],
      [...formats, "-i"],
    );
  });
}

/**
 * A program that reads an uploaded file may use half of the memory here. A file made to take more
 * then ends that program, and not the server beside it.
 */
function limitMemory(program: string, args: string[]): [string, string[]] {
  if (!args.includes("-format_whitelist") || !existsSync(PRLIMIT)) return [program, args];
  const here = Math.min(totalmem(), process.constrainedMemory() || Number.POSITIVE_INFINITY);
  const bytes = Math.floor(Math.min(MAX_MEMORY_BYTES, here / 2));
  return [PRLIMIT, [`--data=${bytes}`, program, ...args]];
}

async function start(program: string, args: string[], options: RunOptions) {
  const { signal, timeoutMs = 10 * MINUTE, onProgress, write, read, maxBytes } = options;
  signal?.throwIfAborted();
  const [command, given] = limitMemory(program, args);
  const child = spawn(command, given, {
    env: { PATH: process.env.PATH },
    stdio: ["pipe", "pipe", "pipe", "pipe"],
  });
  const kill = () => {
    child.kill("SIGKILL");
    // Unread output would keep the pipe open, even when the process ended by itself long ago.
    child.stdout.destroy();
  };
  // Whoever reads output that was cut off may wait for its end for ever, so nobody waits for them.
  const cutOff = Promise.withResolvers<never>();
  const quit = () => {
    kill();
    closed.catch(() => {}).then(cutOff.reject);
  };
  signal?.addEventListener("abort", quit);
  let stopped: FfmpegError | null = null;
  const stop = (error: FfmpegError) => {
    stopped ??= error;
    quit();
  };
  const timer = setTimeout(
    () => stop(new FfmpegError(`FFmpeg was stopped after ${timeoutMs / 1000} s.`, "timed-out")),
    timeoutMs,
  );
  // Below the web server, which has to answer while media is processed.
  if (child.pid) ignoreErrors(() => setPriority(child.pid!, 10));

  let log = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    log = (log + text).slice(-1_000_000);
    // FFmpeg would go on without the rest of the sound, after 20 minutes of silence, and call that
    // a success.
    if (log.slice(-text.length - GAP_FOUND.length).includes(GAP_FOUND)) {
      stop(new FfmpegError("There is a very long gap in the sound.", "gap"));
    }
  });
  (child.stdio[3] as Readable).setEncoding("utf8").on("data", (text: string) => {
    const done = [...text.matchAll(/^out_time_us=(\d+)/gm)].at(-1);
    if (done) onProgress?.(Number(done[1]) / 1000);
  });
  // Ending early is normal for FFmpeg; the exit code says whether it was a failure.
  child.stdin.on("error", () => {});

  const stdout: Buffer[] = [];
  let bytes = 0;
  const keep = (chunk: Buffer) => {
    bytes += chunk.length;
    if (maxBytes && bytes > maxBytes) stop(new FfmpegError("The file has too much to say."));
    else stdout.push(chunk);
  };
  const closed = new Promise<void>((resolve, reject) => {
    child.on("error", (error) =>
      reject(new FfmpegError(`Could not start ${program}: ${error.message}`, "not-started")),
    );
    child.on("close", (code, killedBy) => {
      if (stopped) reject(stopped);
      else if (code === 0) resolve();
      else if (command === PRLIMIT && (code === 126 || code === 127))
        reject(new FfmpegError(`Could not start ${program}.`, "not-started"));
      else if (killedBy) reject(new FfmpegError(`FFmpeg was killed by ${killedBy}.`, "killed"));
      else {
        // Too many tracks also end in "Cannot allocate memory".
        const reason = log.includes("No space left on device")
          ? "disk-full"
          : log.includes("Cannot allocate memory") && !log.includes("max_streams")
            ? "no-memory"
            : "failed";
        reject(new FfmpegError(lastErrors(log) || `FFmpeg ended with code ${code}.`, reason));
      }
    });
  });
  try {
    const input = write ? write(child.stdin) : Promise.resolve(void child.stdin.end());
    if (!read) child.stdout.on("data", keep);
    // A failing reader or writer must not leave the process waiting for it forever.
    const pipes = Promise.all([input, read?.(child.stdout)]).catch(async (error) => {
      kill();
      await closed.catch(() => {});
      throw error;
    });
    await Promise.race([Promise.all([closed, pipes]), cutOff.promise]);
  } catch (error) {
    signal?.throwIfAborted();
    // Whoever read the output only saw that it broke off.
    throw stopped ?? error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", quit);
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
