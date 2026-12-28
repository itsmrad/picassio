import { clamp01, EASE, lerp, noise, overshoot } from "./ease.ts";
import type { Box } from "./stage.ts";
import { around, type Matrix, STILL, scale, shift, times, turn } from "./vector.ts";

/** How the things in a drawing move. Every movement gets ready, goes a little too far, and settles. */

export const INS = [
  ...["pop", "draw", "grow", "fade", "up", "down", "left", "right", "gather"],
  ...["swim", "fly", "slam"],
] as const;
export const OUTS = [
  ...["fade", "shrink", "fall", "up", "left", "right", "scatter"],
  ...["burst", "swim", "fly", "dive"],
] as const;
export const LOOPS = [
  ...["float", "sway", "breathe", "pulse", "spin", "twinkle", "drift", "shake", "flow"],
  ...["swim", "bounce", "orbit"],
] as const;
/** What a thing does on the spot, and how long that takes. */
const ACT_MS = {
  ...{ jump: 900, turn: 480, shake: 650, squash: 600, lunge: 800, nod: 700, gasp: 650 },
  ...{ spin: 850, wobble: 1000, flicker: 700 },
};
export type Act = keyof typeof ACT_MS;
export const ACTS = Object.keys(ACT_MS) as Act[];

/** From 0 to 1 with a small step back first and a little too far at the end. */
export function weighted(p: number): number {
  if (p <= 0) return 0;
  const READY = 0.2;
  if (p < READY) return -0.07 * Math.sin((p / READY) * (Math.PI / 2));
  return lerp(-0.07, 1, overshoot((p - READY) / (1 - READY), 0.07));
}

/** Swings from 1 to 0, to and fro. */
const ringing = (p: number, swings = 3) => Math.cos(p * Math.PI * 2 * swings) * (1 - p) ** 2;
const middle = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2] as const;
const foot = (b: Box) => [b.x + b.w / 2, b.y + b.h] as const;

/** -1 for what faces left, as all our figures do, and 1 for what was flipped. */
export type Facing = -1 | 1;

export function acted(how: Act, sinceMs: number, box: Box, facing: Facing): Matrix {
  const p = clamp01(sinceMs / ACT_MS[how]);
  if (p <= 0 || (p >= 1 && how !== "turn")) return STILL;
  const onFoot = (m: Matrix) => around(...foot(box), m);
  const flat = (much: number) => onFoot(scale(1 + much * 0.7, 1 - much));
  switch (how) {
    case "jump": {
      if (p < 0.2) return flat(0.2 * Math.sin((p / 0.2) * Math.PI * 0.6));
      if (p > 0.78) return flat(0.22 * ringing((p - 0.78) / 0.22, 1));
      const up = (p - 0.2) / 0.58;
      const high = Math.min(260, box.h * 0.55) * 4 * up * (1 - up);
      return times(shift(0, -high), flat(-0.12 * Math.sin(up * Math.PI)));
    }
    case "turn": {
      const side = Math.cos(EASE.inOut(p) * Math.PI);
      return around(...middle(box), scale(Math.abs(side) < 0.06 ? 0.06 : side, 1));
    }
    case "squash":
      return flat(p < 0.25 ? 0.34 * Math.sin((p / 0.25) * (Math.PI / 2)) : 0.34 * ringing(p, 2));
    case "lunge": {
      const far = Math.min(230, box.w * 0.45) * facing;
      const go = p < 0.25 ? -0.25 * Math.sin((p / 0.25) * Math.PI * 0.5) : 0;
      const out = p < 0.25 ? 0 : lerp(-0.25, 0, clamp01((p - 0.25) / 0.1));
      const hit = p < 0.25 ? 0 : Math.sin(clamp01((p - 0.25) / 0.75) * Math.PI) ** 0.6;
      return times(shift(far * (go + out + hit), 0), onFoot(turn(facing * 7 * hit)));
    }
    case "nod":
      return onFoot(turn(facing * 9 * Math.sin(p * Math.PI * 4) * (1 - p)));
    case "gasp":
      return onFoot(scale(1 + 0.13 * ringing(p, 2) * Math.min(1, p * 9)));
    case "spin":
      return around(...middle(box), turn(360 * weighted(p)));
    case "wobble":
      return onFoot(turn(12 * Math.sin(p * Math.PI * 6) * (1 - p) ** 1.4));
    case "shake": {
      const much = 26 * (1 - p);
      return shift(noise(sinceMs / 38, 3) * much, noise(sinceMs / 38, 11) * much * 0.6);
    }
    default:
      return STILL;
  }
}

/** A light that fails, or a thing that is hardly there. */
export const flickers = (how: Act, sinceMs: number) =>
  how === "flicker" && sinceMs > 0 && sinceMs < ACT_MS.flicker && Math.sin(sinceMs / 28) < 0
    ? 0.25
    : 1;

export function looped(loop: string, ms: number, index: number, box: Box, facing: Facing): Matrix {
  const beat = ms + index * 377;
  switch (loop) {
    case "float":
      return shift(noise(index) * 4, Math.sin(beat / 560) * 13);
    case "sway":
      return around(...foot(box), turn(Math.sin(beat / 640) * 4.5));
    case "breathe": {
      const deep = Math.sin(beat / 700);
      return around(...foot(box), scale(1 + deep * 0.018, 1 + deep * 0.04));
    }
    case "pulse": {
      const p = (ms % 1000) / 1000;
      const much = 0.1 * Math.exp(-7 * p) * Math.sin(p * Math.PI * 4);
      return around(...middle(box), scale(1 + much));
    }
    case "spin":
      return around(...middle(box), turn((ms / 6000) * 360));
    case "drift":
      return shift(Math.sin(beat / 2600) * 60, Math.sin(beat / 1700) * 12);
    case "shake":
      return shift(noise(ms / 55, index) * 8, noise(ms / 55, index + 9) * 8);
    case "swim": {
      const wave = Math.sin(beat / 330);
      const on = shift(
        Math.sin(beat / 800) * 64 * facing,
        Math.sin(beat / 420) * 34 + Math.sin(beat / 1300) * 14,
      );
      const tail = turn(Math.cos(beat / 420) * 7 * facing);
      return times(
        on,
        around(...middle(box), times(tail, scale(1 + wave * 0.025, 1 - wave * 0.03))),
      );
    }
    case "bounce": {
      const p = (beat % 720) / 720;
      const high = Math.min(90, box.h * 0.25) * 4 * p * (1 - p);
      const flat = Math.max(0, 1 - Math.min(p, 1 - p) * 9) * 0.12;
      return times(shift(0, -high), around(...foot(box), scale(1 + flat, 1 - flat)));
    }
    case "orbit": {
      const angle = (ms / 2600) * Math.PI * 2 + index;
      return shift(Math.cos(angle) * 60, Math.sin(angle) * 28);
    }
    default:
      return STILL;
  }
}

/** A way in or out that crosses the picture. `far` is 1 outside and 0 in its place. */
export function travelled(
  how: "swim" | "fly" | "dive",
  far: number,
  box: Box,
  facing: Facing,
  isLeaving: boolean,
): Matrix {
  if (far === 0) return STILL;
  // It looks where it goes: it comes from behind itself and leaves ahead.
  const side = isLeaving ? facing : -facing;
  const [cx, cy] = middle(box);
  const away = side > 0 ? 1100 - cx + box.w / 2 : cx + 100 + box.w / 2;
  if (how === "swim") {
    const lift = Math.sin(far * Math.PI * 1.6) * 70;
    const tilt = Math.cos(far * Math.PI * 1.6) * far * 14 * facing;
    return times(shift(side * away * far, lift), around(cx, cy, turn(tilt)));
  }
  if (how === "dive") {
    const down = 1150 - cy + box.h / 2;
    const deep = far * far;
    const up = Math.sin(Math.min(1, far * 2.2) * Math.PI) * 90;
    return times(
      shift(facing * 260 * far, down * deep - up),
      around(cx, cy, turn(-facing * -48 * Math.min(1, far * 1.6))),
    );
  }
  // It flies off into the distance, or comes out of it.
  const arc = Math.sin(far * Math.PI) * 120;
  return times(
    shift(side * away * 0.75 * far, -420 * far ** 1.4 - arc),
    around(cx, cy, times(turn(side * 24 * far), scale(1 - 0.78 * far))),
  );
}
