import type { FieldValue } from "../fields.ts";
import { breathe } from "./breathe.ts";
import { mean, median, mostCommon } from "./numbers.ts";
import { register } from "./register.ts";
import type { Scan } from "./scan.ts";

/** What the camera does inside one shot, and how often the drawing changes. */

export interface ShotMotion {
  kind: "still" | "pan" | "zoom" | "shaky";
  /** Percent bigger each second while the shot drifts; 0 when it does not. */
  drift: number;
  /** Quick zooms inside the shot. */
  punches: Array<{ atMs: number; scale: number; easing: Easing | null }>;
  /** Part of the shot the camera could be followed. */
  followed: number;
}
type Easing = FieldValue<"look.easing">;

/** Percent per second. Faster than this it is no slow zoom: the camera itself travels. */
export const FASTEST_ZOOM = 6;

export async function readMotion(scan: Scan, from: number, to: number): Promise<ShotMotion> {
  const { fps, grey, greySize } = scan;
  const step = Math.max(1, Math.round(fps / 10));
  const scales = [0];
  const moves: Array<{ dx: number; dy: number }> = [];
  let good = 0;
  for (let i = from; i + step < to; i += step) {
    await breathe();
    const shift = register(grey[i]!, grey[i + step]!, greySize);
    const ok = shift.match > 0.7 && Math.abs(Math.log(shift.scale)) < 0.4;
    if (ok) good++;
    scales.push(scales.at(-1)! + (ok ? Math.log(shift.scale) : 0));
    moves.push(ok ? { dx: shift.dx, dy: shift.dy } : { dx: 0, dy: 0 });
  }
  const seconds = (moves.length * step) / fps;
  if (moves.length < 3) return { kind: "still", drift: 0, punches: [], followed: 0 };

  const punches = findPunches(scales, scan, from, step);
  const quick = punches.reduce((total, p) => total + Math.log(p.scale), 0);
  const growth = (await slowGrowth(scan, from, step, scales, punches)) - quick;
  const drift = (Math.exp(growth / seconds) - 1) * 100;
  const path = Math.hypot(mean(moves.map((m) => m.dx)), mean(moves.map((m) => m.dy)));
  const travel = (path * moves.length) / seconds;
  // Shaking goes back and forth: a lot of movement that adds up to little.
  const jitter = mean(
    moves.slice(1).map((m, i) => Math.hypot(m.dx - moves[i]!.dx, m.dy - moves[i]!.dy)),
  );
  const drifts = Math.abs(drift) > 0.7 && Math.abs(growth) > 0.012;
  const kind = drifts ? "zoom" : travel > 0.025 ? "pan" : jitter > 0.0022 ? "shaky" : "still";
  // While the camera travels, a quicker moment is no punch-in.
  const travels = Math.abs(drift) > FASTEST_ZOOM;
  return {
    ...{ kind, drift: drifts ? drift : 0, punches: travels ? [] : punches },
    followed: good / moves.length,
  };
}

/**
 * How much the picture grows over the shot. Tenths of a second apart, pictures differ so little that
 * each step comes out a bit too small, and it adds up. A second apart, the same error hardly counts.
 */
async function slowGrowth(
  { fps, grey, greySize, startMs }: Scan,
  from: number,
  step: number,
  scales: number[],
  punches: ShotMotion["punches"],
): Promise<number> {
  let growth = 0;
  const far = Math.max(1, Math.round(fps / step));
  for (let i = 0; i + 1 < scales.length; i += far) {
    await breathe();
    const end = Math.min(scales.length - 1, i + far);
    const steps = scales[end]! - scales[i]!;
    const [a, b] = [from + i * step, from + end * step];
    const at = (frame: number) => startMs + (frame * 1000) / fps;
    const quick = punches.some((p) => p.atMs < at(b) && p.atMs + 600 > at(a));
    const whole = register(grey[a]!, grey[b]!, greySize, Math.exp(steps));
    const agrees = Math.abs(Math.log(whole.scale) - steps) < Math.abs(steps) * 0.4 + 0.004;
    growth += !quick && whole.match > 0.7 && agrees ? Math.log(whole.scale) : steps;
  }
  return growth;
}

/** Less than this is somebody leaning towards the camera. */
export const SMALLEST_PUNCH = 1.075;

/** Jumps in scale that take at most half a second. */
function findPunches(scales: number[], scan: Scan, from: number, step: number) {
  const punches: ShotMotion["punches"] = [];
  const reach = Math.max(2, Math.round((0.5 * scan.fps) / step));
  let i = 0;
  const changeFrom = (at: number) => scales[Math.min(scales.length - 1, at + reach)]! - scales[at]!;
  while (i < scales.length - 1) {
    // Starts late enough to see the whole movement, not only how it begins.
    while (i + 1 < scales.length && Math.abs(changeFrom(i + 1)) > Math.abs(changeFrom(i)) + 1e-4)
      i++;
    const end = Math.min(scales.length - 1, i + reach);
    const change = changeFrom(i);
    const slow = Math.abs(scales[Math.min(scales.length - 1, i + 2 * reach)]! - scales[end]!);
    if (Math.abs(change) > Math.log(SMALLEST_PUNCH) && slow < Math.abs(change) * 0.6) {
      const window = scales.slice(i, end + 1).map((s) => (s - scales[i]!) / change);
      punches.push({
        atMs: Math.round(scan.startMs + ((from + i * step) * 1000) / scan.fps),
        scale: Math.exp(change),
        easing: readEasing(window),
      });
      i = end + 1;
    } else i++;
  }
  return punches;
}

/** Names the curve of a movement that goes from 0 to 1. */
export function readEasing(progress: number[]): Easing | null {
  const first = progress.findIndex((p) => p > 0.03);
  const last = progress.findIndex((p) => p > 0.97);
  if (first < 0 || last - first < 3) return null;
  if (Math.max(...progress) > 1.06) return "spring";
  const part = progress.slice(Math.max(0, first - 1), last + 1);
  const at = (q: number) => part[Math.round((part.length - 1) * q)]!;
  const middle = at(0.5);
  if (middle > 0.62) return "out";
  if (middle < 0.38) return "in";
  const [edge, center] = [at(0.2) - at(0), at(0.6) - at(0.4)];
  return edge < center * 0.75 ? "inOut" : "linear";
}

/**
 * How many new drawings a second there are while something moves. Hand-drawn animation often holds
 * each drawing for two or three frames.
 */
export function drawingsPerSecond(scan: Scan, change: Float64Array) {
  const gaps: number[] = [];
  let last = -1;
  for (let i = 1; i < change.length; i++) {
    if (change[i]! < 0.12) continue;
    if (last > 0 && i - last <= scan.fps / 4) gaps.push(i - last);
    last = i;
  }
  const usual = mostCommon(gaps);
  if (!usual || gaps.length < 12) return null;
  return { value: scan.fps / Math.max(usual.value, median(gaps)), agreement: usual.share };
}
