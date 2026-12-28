import { type FilmPlan, FPS } from "@picassio/scenes";
import type { Services } from "../services.ts";

/** Looks at every frame of a finished film in a small copy, for what went wrong while filming. */

const [LONG, SHORT] = [128, 72];
const PIXELS = LONG * SHORT;
/** Of 255. Darker than this is black on a phone. */
const LIT = 40;
/** With less of the picture lit, there is nothing to see. */
const LEAST_LIT = 0.01;
/** Shorter than this, black is a blink. */
const BLACK_FRAMES = 0.3 * FPS;
/** Films of ours always move a little, so a picture that stands still is broken. */
const FROZEN_FRAMES = FPS;
/** What packing a picture changes in it, at most. */
const SAME = 2;
/** The least change of a clear cut, and how much stronger it is than the frame where it should be. */
const CUT = 25;
const STRONGER = 3;
const NEAR = 6;

/** Something that a viewer would see, with the shot in which it is. Without one, all of it is wrong. */
export interface Broken {
  shot?: string;
  what: string;
}

/** How each frame differs from the one before it. */
interface Change {
  /** The largest change of any one place, and the usual one. */
  most: number;
  usual: number;
  lit: number;
}

export async function watch(
  { ffmpeg }: Pick<Services, "ffmpeg">,
  path: string,
  plan: Pick<FilmPlan, "shape" | "shots">,
  signal: AbortSignal,
): Promise<Broken[]> {
  const size = plan.shape === "16:9" ? `${LONG}:${SHORT}` : `${SHORT}:${LONG}`;
  const small = ["-an", "-vf", `scale=${size},format=gray`, "-f", "rawvideo", "pipe:1"];
  const { stdout } = await ffmpeg.run(["-i", path, ...small], { signal });
  return brokenIn(changesIn(stdout), plan.shots);
}

export function changesIn(pixels: Buffer): Change[] {
  const all: Change[] = [];
  for (let start = 0; start + PIXELS <= pixels.length; start += PIXELS) {
    let [most, sum, lit] = [0, 0, 0];
    for (let i = start; i < start + PIXELS; i++) {
      const now = pixels[i]!;
      if (now > LIT) lit++;
      if (!start) continue;
      const change = Math.abs(now - pixels[i - PIXELS]!);
      sum += change;
      if (change > most) most = change;
    }
    all.push({ most, usual: sum / PIXELS, lit: lit / PIXELS });
  }
  return all;
}

export function brokenIn(
  frames: Change[],
  shots: Pick<FilmPlan["shots"][number], "id" | "from" | "frames">[],
) {
  const broken: Broken[] = [];
  const last = shots.at(-1)!;
  const planned = last.from + last.frames;
  if (Math.abs(frames.length - planned) > 1) {
    const [is, wanted] = [frames.length, planned].map((n) => `${(n / FPS).toFixed(1)}s`);
    return [{ what: `The film is ${is} long and not ${wanted}.` }];
  }
  for (const { id, from, frames: long } of shots) {
    const its = frames.slice(from, from + long);
    const tell = (what: string, [at, count]: [number, number]) =>
      broken.push({
        shot: id,
        what: `shot ${id}: the picture is ${what} for ${(count / FPS).toFixed(1)}s, from ${(at / FPS).toFixed(1)}s on.`,
      });
    const black = longest(its.map(({ lit }) => lit < LEAST_LIT));
    if (black[1] >= Math.min(BLACK_FRAMES, long)) tell("black", black);
    // The first frame of a shot always differs from the one before the cut.
    const still = longest(its.map(({ most }, i) => i > 0 && most <= SAME));
    if (still[1] >= FROZEN_FRAMES && black[1] < still[1]) tell("frozen", still);
    if (!from) continue;
    const here = Math.max(...frames.slice(from - 1, from + 2).map(({ usual }) => usual));
    const around = [...frames.slice(from - NEAR, from - 1), ...frames.slice(from + 2, from + NEAR)];
    const other = Math.max(0, ...around.map(({ usual }) => usual));
    if (other > CUT && other > here * STRONGER)
      broken.push({ shot: id, what: `shot ${id}: it does not begin where it was planned.` });
  }
  return broken;
}

/** Where the longest run of these begins, and how long it is. */
function longest(all: boolean[]): [number, number] {
  let [best, run]: [[number, number], number] = [[0, 0], 0];
  for (const [i, is] of all.entries()) {
    run = is ? run + 1 : 0;
    if (run > best[1]) best = [i - run + 1, run];
  }
  return best;
}
