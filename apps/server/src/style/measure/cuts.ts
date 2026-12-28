import type { CutKind } from "../fields.ts";
import { breathe } from "./breathe.ts";
import { SMALLEST_PUNCH } from "./motion.ts";
import { mean, median, quantile } from "./numbers.ts";
import { register } from "./register.ts";
import type { Scan, Size } from "./scan.ts";
import { TEXT_FPS } from "./scan.ts";

/** Finds where one shot ends and the next begins, and what the change looks like. */

export interface Cut {
  /** First frame of the new shot, counted from the start of the scan. */
  frame: number;
  atMs: number;
  kind: CutKind;
  /** 0 for a hard cut. */
  durationMs: number;
  /** The picture jumped closer (above 1) or back (below 1) on the same scene. */
  punch: number | null;
  /** The same framing goes on after a piece was cut out. */
  jump: boolean;
}

/** Mean difference of two thumbnails, leaving out cells covered by lettering. */
function difference(a: Uint8Array, b: Uint8Array, covered: Uint8Array | null) {
  let [total, cells, changed] = [0, 0, 0];
  for (let i = 0, c = 0; i < a.length; i += 3, c++) {
    if (covered?.[c]) continue;
    const d =
      (Math.abs(a[i]! - b[i]!) +
        Math.abs(a[i + 1]! - b[i + 1]!) +
        Math.abs(a[i + 2]! - b[i + 2]!)) /
      3;
    total += d;
    cells++;
    if (d > 7) changed++;
  }
  return cells ? { by: total / cells, spread: changed / cells } : { by: 0, spread: 0 };
}

/** Cells of the thumbnail under lettering around this frame, so changing captions are not cuts. */
function coveredCells(scan: Scan, frame: number): Uint8Array | null {
  const { width, height } = scan.thumbSize;
  const at = Math.floor((frame / scan.fps) * TEXT_FPS);
  let cells: Uint8Array | null = null;
  for (let i = Math.max(0, at - 1); i <= Math.min(scan.text.length - 1, at + 2); i++) {
    for (const block of scan.text[i]!.blocks) {
      cells ??= new Uint8Array(width * height);
      const half = block.letter * (0.8 + 0.8 * (block.lines - 1)) + 0.02;
      const x0 = Math.max(0, Math.floor((block.x0 - 0.03) * width));
      const x1 = Math.min(width - 1, Math.floor((block.x1 + 0.03) * width));
      const y0 = Math.max(0, Math.floor((block.y - half) * height));
      const y1 = Math.min(height - 1, Math.floor((block.y + half) * height));
      for (let y = y0; y <= y1; y++) cells.fill(1, y * width + x0, y * width + x1 + 1);
    }
  }
  return cells;
}

export interface CutScan {
  cuts: Cut[];
  /** Difference of each frame from the one before it. */
  change: Float64Array;
}

export async function findCuts(scan: Scan): Promise<CutScan> {
  const { thumbs, frames } = scan;
  const change = new Float64Array(frames);
  const spread = new Float64Array(frames);
  for (let i = 1; i < frames; i++) {
    await breathe();
    const { by, spread: s } = difference(thumbs[i - 1]!, thumbs[i]!, coveredCells(scan, i));
    change[i] = by;
    spread[i] = s;
  }
  const cuts: Cut[] = [];
  const dips = findDips(scan);
  const reach = Math.round(scan.fps / 3);
  for (let i = 1; i < frames; i++) {
    if (change[i]! < 1.5 || dips.some((d) => i > d.start && i <= d.end)) continue;
    await breathe();
    const near: number[] = [];
    for (let j = Math.max(1, i - reach); j <= Math.min(frames - 1, i + reach); j++) {
      if (j !== i) near.push(change[j]!);
    }
    const usual = median(near);
    if (change[i]! < 3 * usual + 1.2 || change[i]! < Math.max(...near) * 1.4) continue;
    if (isFlash(scan, i, change[i]!)) continue;
    const obvious = change[i]! > 14 && spread[i]! > 0.4;
    const jump = compare(scan, i);
    const real =
      obvious ||
      jump.punch !== null ||
      // Someone moved between two frames while everything around them stayed.
      (change[i]! > 6 * usual + 1.5 && spread[i]! > 0.08 && usual < 2.5);
    if (!real) continue;
    cuts.push({
      frame: i,
      atMs: Math.round(scan.startMs + (i * 1000) / scan.fps),
      kind: "cut",
      durationMs: 0,
      ...jump,
    });
  }
  const gradual = await findGradual(scan, change, [
    ...cuts.map(({ frame }) => ({ start: frame, end: frame })),
    ...dips,
  ]);
  const through = dips.flatMap((d) => (d.kind ? [gradualCut(scan, d.start, d.end, d.kind)] : []));
  return { cuts: joinHalves(scan, [...cuts, ...gradual, ...through]), change };
}

interface Stretch {
  start: number;
  end: number;
}

/**
 * Where the picture goes to plain black or white and comes back. Going in and coming out can take
 * very different times, so this looks for the plain pictures between them. Without a kind it is no
 * change of shot: a flash, or the video fading in at the start or out at the end.
 */
function findDips(scan: Scan): Array<Stretch & { kind: CutKind | null }> {
  const { thumbs, frames, fps } = scan;
  const light = thumbs.map(brightness);
  const plain = (i: number, dark: boolean) =>
    (dark ? light[i]! < 20 : light[i]! > 235) &&
    thumbs[i]!.filter((v) => Math.abs(v - light[i]!) > 24).length < thumbs[i]!.length * 0.05;
  const dips: Array<Stretch & { kind: CutKind | null }> = [];
  for (let i = 0; i < frames; i++) {
    const dark = light[i]! < 128;
    if (!plain(i, dark)) continue;
    let end = i;
    while (end + 1 < frames && plain(end + 1, dark)) end++;
    const next = end;
    // A picture that stays black for longer is a part of the video of its own.
    if (end - i <= fps * 1.2) {
      const away = (from: number, step: 1 | -1) => {
        const last = Math.max(0, Math.min(frames - 1, from + step * Math.round(fps)));
        let at = from;
        while (at !== last && (light[at + step]! - light[at]!) * (dark ? 1 : -1) > 0.7) at += step;
        return at;
      };
      const start = away(i, -1);
      end = away(end, 1);
      const edge = i === 0 || next === frames - 1;
      const sides = [light[start]!, light[end]!];
      const clear = dark ? Math.min(...sides) > 40 : Math.max(...sides) < 215;
      const changes = difference(thumbs[start]!, thumbs[end]!, null).by >= 8;
      if (edge || clear) {
        const kind = edge || !changes ? null : dark ? "fadeBlack" : "fadeWhite";
        dips.push({ start, end, kind });
      }
    }
    i = Math.max(next, end);
  }
  return dips;
}

/**
 * A dip to black, white, or blur is found as two changes, into it and out of it. When a change right
 * after another one makes such a dip with it, they are one. So are two parts of one wipe or slide.
 */
function joinHalves(scan: Scan, cuts: Cut[]): Cut[] {
  const { fps } = scan;
  const joined: Cut[] = [];
  const half = (cut: Cut) => Math.max(1, Math.round((cut.durationMs * fps) / 2000));
  for (const cut of cuts.sort((a, b) => a.frame - b.frame)) {
    const last = joined.at(-1);
    const gradual = cut.durationMs || last?.durationMs;
    if (last && gradual && cut.frame - half(cut) - (last.frame + half(last)) < fps * 0.7) {
      const start = Math.max(0, last.frame - half(last));
      const end = Math.min(scan.frames - 1, cut.frame + half(cut));
      const kind = classify(scan, start, end);
      const dips = kind === "fadeBlack" || kind === "fadeWhite" || kind === "blur";
      if (kind && (dips || (kind === last.kind && kind === cut.kind))) {
        joined[joined.length - 1] = gradualCut(scan, start, end, kind);
        continue;
      }
    }
    joined.push(cut);
  }
  return joined;
}

function gradualCut({ startMs, fps }: Scan, start: number, end: number, kind: CutKind): Cut {
  const frame = Math.round((start + end) / 2);
  const durationMs = Math.round(((end - start) * 1000) / fps);
  // Blending over two or three frames looks like a cut.
  const cut = kind === "crossfade" && durationMs < 180;
  return {
    ...{ frame, atMs: Math.round(startMs + (frame * 1000) / fps), punch: null, jump: false },
    ...(cut ? { kind: "cut", durationMs: 0 } : { kind, durationMs }),
  };
}

/** A single odd frame, after which the old picture is back. */
function isFlash(scan: Scan, i: number, change: number): boolean {
  const { thumbs, frames } = scan;
  for (const length of [1, 2, 3]) {
    const after = i + length;
    if (after >= frames) return false;
    if (difference(thumbs[i - 1]!, thumbs[after]!, null).by < change * 0.35) return true;
  }
  return false;
}

/** Whether the picture after a cut is the one before it, closer, further, or the same. */
function compare(scan: Scan, i: number): Pick<Cut, "punch" | "jump"> {
  const [a, b] = [scan.grey[i - 1]!, scan.grey[i]!];
  const best = [1, 1.2, 1.45, 1.8, 0.83, 0.69, 0.55]
    .map((guess) => register(a, b, scan.greySize, guess))
    .reduce((x, y) => (y.match > x.match + 0.01 ? y : x));
  if (best.match < 0.8) return { punch: null, jump: false };
  const closer = Math.abs(Math.log(best.scale)) > Math.log(SMALLEST_PUNCH);
  return { punch: closer ? best.scale : null, jump: true };
}

// Gradual changes -----------------------------------------------------------------------------

async function findGradual(scan: Scan, change: Float64Array, known: Stretch[]): Promise<Cut[]> {
  const { fps, frames, thumbs } = scan;
  const found: Cut[] = [];
  const edges = [
    { start: 0, end: 0 },
    ...known.sort((a, b) => a.start - b.start),
    { start: frames, end: frames },
  ];
  const window = Math.max(4, Math.round(fps * 0.35));
  for (let e = 0; e + 1 < edges.length; e++) {
    const [from, to] = [edges[e]!.end, edges[e + 1]!.start];
    let t = from;
    /** End of the last change found, so that none is found twice. */
    let done = from;
    while (t + window < to) {
      await breathe();
      const apart = difference(thumbs[t]!, thumbs[t + window]!, null).by;
      if (apart < 9) {
        t += 2;
        continue;
      }
      const next = [0.35, 0.12].flatMap((quiet) => {
        const span = widen(change, t, t + window, done, to, fps, quiet);
        const kind = settles(thumbs, span, done, to) && classify(scan, span.start, span.end);
        return kind ? [{ ...span, kind }] : [];
      })[0];
      if (!next) {
        t += 2;
        continue;
      }
      found.push(gradualCut(scan, next.start, next.end, next.kind));
      done = next.end + 1;
      t = done;
    }
  }
  return found;
}

/**
 * Whether the picture is calmer before and after a change than during it. When a camera runs
 * through a scene, everything changes all the time, and nothing there is a transition.
 */
function settles(thumbs: Uint8Array[], { start, end }: Stretch, from: number, to: number) {
  const length = end - start;
  const [before, after] = [Math.max(from, start - length), Math.min(to - 1, end + length)];
  const during = difference(thumbs[start]!, thumbs[end]!, null).by;
  return [
    [before, start],
    [end, after],
  ].every(([a, b]) => {
    const part = (b! - a!) / length;
    return part < 0.25 || difference(thumbs[a!]!, thumbs[b!]!, null).by < during * 0.45 * part + 2;
  });
}

/** Stretches a window to where the picture starts and stops changing. */
function widen(
  change: Float64Array,
  start: number,
  end: number,
  from: number,
  to: number,
  fps: number,
  /** Where the change counts as over, as a part of its peak. Low, it runs through a calm middle. */
  quietPart: number,
): { start: number; end: number } {
  let peak = start + 1;
  const limit = Math.min(to - 1, end + Math.round(fps * 0.5));
  for (let i = start + 1; i <= limit; i++) if (change[i]! > change[peak]!) peak = i;
  // Grain and movement set the usual level; the change itself stands well above it.
  const near = change.subarray(Math.max(from + 1, peak - fps * 3), Math.min(to, peak + fps * 3));
  const usual = quantile(near, 0.3);
  const quiet = usual + (change[peak]! - usual) * quietPart;
  const longest = Math.round(fps * 1.6);
  let a = peak;
  let b = peak;
  while (a - 1 > from && b - a < longest && mean([change[a - 1]!, change[a - 2] ?? 0]) > quiet) a--;
  while (b + 1 < to && b - a < longest && mean([change[b + 1]!, change[b + 2] ?? 0]) > quiet) b++;
  return { start: Math.max(from, a - 1), end: Math.min(to - 1, b) };
}

function classify(scan: Scan, start: number, end: number): CutKind | null {
  const { thumbs, thumbSize, grey, greySize, fps } = scan;
  if (end - start < 3 || end - start > fps * 2.2) return null;
  const [a, b] = [thumbs[start]!, thumbs[end]!];
  const whole = difference(a, b, null).by;
  if (whole < 8) return null;
  const steps = [0.2, 0.35, 0.5, 0.65, 0.8].map(
    (q) => thumbs[Math.round(start + (end - start) * q)]!,
  );

  const light = [a, ...steps, b].map(brightness);
  const [low, high] = [Math.min(...light), Math.max(...light)];
  const ends = [light[0]!, light.at(-1)!];
  if (low < 22 && low < Math.min(...ends) * 0.45) return "fadeBlack";
  if (high > 232 && high > Math.max(...ends) + 25) return "fadeWhite";

  const sharp = [start, Math.round((start + end) / 2), end].map((i) =>
    sharpness(grey[i]!, greySize),
  );
  if (sharp[1]! < 0.45 * Math.min(sharp[0]!, sharp[2]!)) return "blur";

  const mixes = steps.map((m) => blend(a, b, m));
  const rising = mixes.every((m, i) => i === 0 || m.part >= mixes[i - 1]!.part - 0.03);
  const covers = rising && mixes[0]!.part < 0.45 && mixes.at(-1)!.part > 0.55;
  if (covers && mean(mixes.map((m) => m.left)) < 0.3) {
    // A camera that moves slowly can look like a mix of its first and last picture.
    return register(grey[start]!, grey[end]!, greySize).match < 0.85 ? "crossfade" : null;
  }
  const unexplained = mean(mixes.map((m) => m.error));
  const slide = findSlide(a, b, steps, thumbSize, Math.min(whole * 0.33, unexplained * 0.6));
  if (slide) return slide;
  const eitherOr = steps.map((m) => pickOne(a, b, m));
  if (
    eitherOr.every((m, i) => i === 0 || m.part >= eitherOr[i - 1]!.part - 0.05) &&
    eitherOr[0]!.part < 0.5 &&
    eitherOr.at(-1)!.part > 0.5 &&
    mean(eitherOr.map((m) => m.left)) < 0.28 * whole &&
    hasOneEdge(a, b, steps, thumbSize)
  ) {
    return "wipe";
  }
  return null;
}

const brightness = (rgb: Uint8Array) => mean(rgb);

/** How well `m` is a mix of `a` and `b`: the part that is `b`, and what the mix leaves unexplained. */
function blend(a: Uint8Array, b: Uint8Array, m: Uint8Array) {
  let [top, bottom] = [0, 0];
  for (let i = 0; i < a.length; i++) {
    const d = b[i]! - a[i]!;
    top += (m[i]! - a[i]!) * d;
    bottom += d * d;
  }
  const part = bottom ? top / bottom : 0;
  let [left, error] = [0, 0];
  for (let i = 0; i < a.length; i++) {
    const miss = m[i]! - a[i]! - part * (b[i]! - a[i]!);
    left += miss * miss;
    error += Math.abs(miss);
  }
  return { part, left: Math.sqrt(left / Math.max(1, bottom)), error: error / a.length };
}

/** How well every cell of `m` is either `a` or `b`. */
function pickOne(a: Uint8Array, b: Uint8Array, m: Uint8Array) {
  let [left, second] = [0, 0];
  for (let i = 0; i < a.length; i += 3) {
    let [da, db] = [0, 0];
    for (let c = i; c < i + 3; c++) {
      da += Math.abs(m[c]! - a[c]!);
      db += Math.abs(m[c]! - b[c]!);
    }
    left += Math.min(da, db) / 3;
    if (db < da) second++;
  }
  return { part: second / (a.length / 3), left: left / (a.length / 3) };
}

/** Whether the new picture arrives behind one edge: straight across, slanted, or as a circle. */
function hasOneEdge(a: Uint8Array, b: Uint8Array, steps: Uint8Array[], { width, height }: Size) {
  const cells = Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [(i % width) / width - 0.5, Math.floor(i / width) / height - 0.5];
    let differs = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) differs += Math.abs(a[c]! - b[c]!);
    return { i: i * 3, x, y, differs };
  }).filter((cell) => cell.differs > 24);
  if (cells.length < (width * height) / 5) return false;
  const total = cells.reduce((t, c) => t + c.differs, 0);
  const orders: Array<(c: { x: number; y: number }) => number> = [
    (c) => c.x,
    (c) => c.y,
    (c) => c.x + c.y,
    (c) => c.x - c.y,
    (c) => Math.hypot(c.x, c.y),
  ];
  return orders.some((order) => {
    const sorted = [...cells].sort((p, q) => order(p) - order(q));
    return [sorted, sorted.toReversed()].some((sweep) =>
      steps.every((m) => {
        const isNew = sweep.map(({ i }) => {
          let nearer = 0;
          for (let c = i; c < i + 3; c++) {
            nearer += Math.abs(m[c]! - a[c]!) - Math.abs(m[c]! - b[c]!);
          }
          return nearer > 0;
        });
        // The edge that explains this step best, and what it leaves on the wrong side.
        let wrong = isNew.reduce((t, n, k) => t + (n ? sweep[k]!.differs : 0), 0);
        let least = wrong;
        for (const [k, n] of isNew.entries()) {
          wrong += n ? -sweep[k]!.differs : sweep[k]!.differs;
          least = Math.min(least, wrong);
        }
        return least < total * 0.1;
      }),
    );
  });
}

const SLIDES = [
  ["slideLeft", -1, 0],
  ["slideRight", 1, 0],
  ["slideUp", 0, -1],
  ["slideDown", 0, 1],
] as const;

/** The new picture travels in, pushing the old one out or covering it. */
function findSlide(
  a: Uint8Array,
  b: Uint8Array,
  steps: Uint8Array[],
  { width, height }: { width: number; height: number },
  largestError: number,
): CutKind | null {
  let best: { kind: CutKind; error: number } | null = null;
  for (const [kind, sx, sy] of SLIDES) {
    const travel = sx ? width : height;
    for (const pushes of [true, false]) {
      const errors: number[] = [];
      const places: number[] = [];
      let last = 0;
      for (const m of steps) {
        let least = Number.POSITIVE_INFINITY;
        let at = 0;
        for (let moved = 1; moved < travel; moved++) {
          const error = slideError(a, b, m, width, height, sx, sy, moved, pushes);
          if (error < least) [least, at] = [error, moved];
        }
        errors.push(at < last ? 255 : least);
        places.push(at / travel);
        last = at;
      }
      // A camera turning sideways also moves the picture, but never all of it.
      if (places[0]! > 0.45 || places.at(-1)! < 0.55) continue;
      const error = mean(errors);
      if (!best || error < best.error) best = { kind, error };
    }
  }
  return best && best.error < largestError ? best.kind : null;
}

function slideError(
  a: Uint8Array,
  b: Uint8Array,
  m: Uint8Array,
  width: number,
  height: number,
  sx: number,
  sy: number,
  moved: number,
  pushes: boolean,
): number {
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Where the new picture's own pixel for this spot would be.
      const bx = x + (sx ? sx * (width - moved) : 0);
      const by = y + (sy ? sy * (height - moved) : 0);
      const fromNew = bx >= 0 && bx < width && by >= 0 && by < height;
      const ax = pushes ? x - sx * moved : x;
      const ay = pushes ? y - sy * moved : y;
      const source = fromNew ? b : a;
      const px = fromNew ? bx : Math.min(width - 1, Math.max(0, ax));
      const py = fromNew ? by : Math.min(height - 1, Math.max(0, ay));
      const [i, j] = [(y * width + x) * 3, (py * width + px) * 3];
      total +=
        Math.abs(m[i]! - source[j]!) +
        Math.abs(m[i + 1]! - source[j + 1]!) +
        Math.abs(m[i + 2]! - source[j + 2]!);
    }
  }
  return total / (width * height * 3);
}

export function sharpness(grey: Uint8Array, { width, height }: { width: number; height: number }) {
  let total = 0;
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = y * width + x;
      total += Math.abs(grey[i]! - grey[i - 1]!) + Math.abs(grey[i]! - grey[i - width]!);
    }
  }
  return total / (width * height);
}
