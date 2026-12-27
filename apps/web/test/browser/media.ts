import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
/** The last argument is the file to make. One that is already there stays. */
async function ffmpeg(args: string[]) {
  const to = args.at(-1)!;
  if (existsSync(to)) return { stdout: Buffer.alloc(0) };
  // Finished under another name first, so that a stopped run leaves nothing half made.
  const partial = join(dirname(to), `partial-${process.pid}-${basename(to)}`);
  const result = await run(
    process.env.FFMPEG_PATH || "ffmpeg",
    ["-v", "error", "-y", "-threads", "4", ...args.slice(0, -1), to === "-" ? to : partial],
    { encoding: "buffer", maxBuffer: 1 << 28 },
  );
  if (to !== "-") await rename(partial, to);
  return result;
}

export const FPS = 30;
export const BITS = 12;

/**
 * Every frame says which one it is: as a number for people, and as a row of black and white squares
 * along the bottom for tests. A beep marks each full second.
 */
function counter(width: number, height: number) {
  const size = Math.floor(width / BITS);
  const squares = Array.from({ length: BITS }, (_, bit) => {
    const box = `x=${bit * size}:y=${height - size}:w=${size}:h=${size}:t=fill`;
    return `drawbox=${box}:color=black,drawbox=${box}:color=white:enable='gt(bitand(n,${1 << bit}),0)'`;
  });
  const text = `drawtext=text='%{frame_num}':fontsize=${Math.round(height / 4)}:fontcolor=white:box=1:boxcolor=black:x=(w-tw)/2:y=(h-th)/2`;
  return [...squares, text].join(",");
}

export interface MediaFiles {
  kind: "video" | "audio" | "image";
  name: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
  files: Partial<Record<"original" | "proxy" | "thumb" | "strip" | "peaks", string>>;
}

export async function makeVideo(dir: string, name: string, seconds: number, size = "1280x720") {
  await mkdir(dir, { recursive: true });
  const [width, height] = size.split("x").map(Number) as [number, number];
  const at = (file: string) => join(dir, `${name}-${file}`);
  const beep = "aevalsrc='0.6*sin(2*PI*1000*t)*lt(mod(t,1),0.05)':s=48000:c=stereo";
  await ffmpeg(
    ["-f", "lavfi", "-i", `testsrc2=s=${size}:r=${FPS}:d=${seconds}`, "-f", "lavfi", "-i"]
      .concat([`${beep}:d=${seconds}`, "-vf", `${counter(width, height)},format=yuv420p`])
      .concat(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-g", "15", "-bf", "0"])
      .concat(["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", at("proxy.mp4")]),
  );
  const tileWidth = 2 * Math.round((80 * (width / height)) / 2);
  await ffmpeg(
    ["-i", at("proxy.mp4"), "-vf", `fps=1,scale=${tileWidth}:80,tile=${seconds}x1`].concat([
      "-frames:v",
      "1",
      at("strip.jpg"),
    ]),
  );
  await writePeaks(at("proxy.mp4"), at("peaks"));
  return {
    kind: "video",
    name: `${name}.mp4`,
    durationMs: seconds * 1000,
    width,
    height,
    hasAudio: true,
    files: {
      original: at("proxy.mp4"),
      proxy: at("proxy.mp4"),
      strip: at("strip.jpg"),
      peaks: at("peaks"),
    },
  } satisfies MediaFiles;
}

/** A tone that swells and fades, so its waveform has a shape. */
export async function makeSound(dir: string, name: string, seconds: number, hertz: number) {
  await mkdir(dir, { recursive: true });
  const at = (file: string) => join(dir, `${name}-${file}`);
  const wave = `aevalsrc='(0.35+0.3*sin(2*PI*t/3))*sin(2*PI*${hertz}*t)':s=48000:c=stereo:d=${seconds}`;
  await ffmpeg(["-f", "lavfi", "-i", wave, "-c:a", "aac", at("proxy.m4a")]);
  await writePeaks(at("proxy.m4a"), at("peaks"));
  return {
    kind: "audio",
    name: `${name}.m4a`,
    durationMs: seconds * 1000,
    width: null,
    height: null,
    hasAudio: true,
    files: { original: at("proxy.m4a"), proxy: at("proxy.m4a"), peaks: at("peaks") },
  } satisfies MediaFiles;
}

export async function makeImage(dir: string, name: string) {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${name}.png`);
  await ffmpeg(["-f", "lavfi", "-i", "mandelbrot=s=1280x720", "-frames:v", "1", path]);
  return {
    kind: "image",
    name: `${name}.png`,
    durationMs: null,
    width: 1280,
    height: 720,
    hasAudio: false,
    files: { original: path, thumb: path },
  } satisfies MediaFiles;
}

/** One byte for each hundredth of a second: the loudest sample in it. */
async function writePeaks(media: string, to: string) {
  if (existsSync(to)) return;
  const { stdout } = await ffmpeg(["-i", media, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"]);
  const samples = new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length >> 1);
  const peaks = new Uint8Array(Math.ceil(samples.length / 80));
  for (const [i, sample] of samples.entries()) {
    const bucket = Math.floor(i / 80);
    peaks[bucket] = Math.max(peaks[bucket]!, Math.min(255, Math.abs(sample) >> 7));
  }
  await writeFile(to, peaks);
}

/** One frame of a test video, unpacked by FFmpeg, as a PNG. */
export async function frameOf(path: string, number: number): Promise<Buffer> {
  const pick = `select=eq(n\\,${number}),scale=in_color_matrix=bt709:out_range=pc,format=rgb24`;
  const { stdout } = await ffmpeg(
    ["-i", path, "-vf", pick, "-frames:v", "1"].concat(["-c:v", "png", "-f", "image2pipe", "-"]),
  );
  return stdout;
}

/** Kept between runs, because making it takes longer than everything else together. */
export const MEDIA_DIR = join(import.meta.dirname, "../../node_modules/.cache/browser-media");
