import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const installed = join(homedir(), ".cache/picassio/bin/ffmpeg");
const program = process.env.FFMPEG_PATH || (existsSync(installed) ? installed : "ffmpeg");

/** The last argument is the file to make. One that is already there stays. */
async function ffmpeg(args: string[]) {
  const to = args.at(-1)!;
  if (existsSync(to)) return to;
  // Finished under another name first, so that a stopped run leaves nothing half made.
  const partial = join(dirname(to), `partial-${process.pid}-${basename(to)}`);
  await mkdir(dirname(to), { recursive: true });
  await run(program, ["-v", "error", "-y", "-threads", "4", ...args.slice(0, -1), partial]);
  await rename(partial, to);
  return to;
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

/** Kept between runs, because making it takes longer than everything else together. */
const DIR = join(import.meta.dirname, "../node_modules/.cache/e2e-media");

export function makeVideo(name: string, seconds: number, size = "1280x720") {
  const [width, height] = size.split("x").map(Number) as [number, number];
  const beep = "aevalsrc='0.6*sin(2*PI*1000*t)*lt(mod(t,1),0.05)':s=48000:c=stereo";
  return ffmpeg(
    ["-f", "lavfi", "-i", `testsrc2=s=${size}:r=${FPS}:d=${seconds}`, "-f", "lavfi", "-i"]
      .concat([`${beep}:d=${seconds}`, "-vf", `${counter(width, height)},format=yuv420p`])
      .concat(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-g", "15", "-bf", "0"])
      .concat(["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", join(DIR, name)]),
  );
}

/** A tone that swells and fades, so its waveform has a shape. */
export function makeSound(name: string, seconds: number, hertz: number) {
  const wave = `aevalsrc='(0.35+0.3*sin(2*PI*t/3))*sin(2*PI*${hertz}*t)':s=48000:c=stereo:d=${seconds}`;
  return ffmpeg(["-f", "lavfi", "-i", wave, "-c:a", "aac", join(DIR, name)]);
}

export const makeImage = (name: string) =>
  ffmpeg(["-f", "lavfi", "-i", "mandelbrot=s=1280x720", "-frames:v", "1", join(DIR, name)]);

/** One frame of a video file as a PNG. The first is 0. */
export async function frameOf(path: string, number: number): Promise<Buffer> {
  const pick = `select=eq(n\\,${number}),scale=in_color_matrix=bt709:out_range=pc,format=rgb24`;
  const args = ["-v", "error", "-i", path, "-vf", pick, "-frames:v", "1"];
  const { stdout } = await run(program, [...args, "-c:v", "png", "-f", "image2pipe", "-"], {
    encoding: "buffer",
    maxBuffer: 1 << 28,
  });
  return stdout;
}
