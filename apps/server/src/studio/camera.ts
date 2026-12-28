import type { Transform } from "@picassio/core";
import type { Scene } from "./plan.ts";

type Keyframes = Transform["keyframes"];

/** How much closer the camera gets, or how much of the picture it passes. */
const SLOW = 0.08;
const QUICK = 0.22;
const HARDLY = 0.04;
/** A quick move is over by then, and the rest of the shot rests. */
const QUICK_PART = 0.35;
const SHAKE_EVERY_MS = 350;

const has = (text: string, words: RegExp) => words.test(text);

/**
 * Moves a camera over a still picture, as the words about a shot say: "Slow move to the right",
 * "Quick push in", "Handheld". A shot in which the camera rests still comes a little closer, because
 * a picture without any movement looks like a mistake.
 * shortcut: it reads English words. Use fields when recipes say in numbers how the camera moves.
 */
export function cameraMove({ shot }: Pick<Scene, "shot">, durationMs: number): Keyframes {
  const text = (shot?.camera ?? "").toLowerCase();
  const quick = has(text, /\b(quick|fast|sudden|snap|whip|crash|rapid)/);
  const amount = quick ? QUICK : SLOW;
  const endMs = quick ? Math.max(1, Math.round(durationMs * QUICK_PART)) : durationMs;
  const ease = quick ? ("out" as const) : ("linear" as const);
  const move = (from: number, to: number) => [
    { atMs: 0, value: from, ease },
    { atMs: endMs, value: to, ease },
  ];
  const right = has(text, /\bright\b/);
  const down = has(text, /\bdown/);
  const sideways = right || has(text, /\bleft\b/);
  const upright = down || has(text, /\b(up|upwards?|rises?)\b(?!\s+close)/);
  const out = has(text, /\b(out|back|backwards?|away)\b/);
  const closer = has(text, /\b(in|into|towards?|closer|forwards?|zoom|push)\b/);
  const shaky = has(text, /\b(hand-?held|shak\w+|wobbl\w+)/);

  if (sideways || upright) {
    // The picture is a little larger than the frame, so its edges stay out of sight.
    const edge = amount / 2;
    // When the camera goes right, what it sees goes left.
    const along = (forward: boolean) =>
      forward ? move(0.5 + edge, 0.5 - edge) : move(0.5 - edge, 0.5 + edge);
    const scale = 1 + amount + 0.02;
    return {
      scale: [{ atMs: 0, value: scale, ease }],
      ...(sideways && { x: along(right) }),
      ...(upright && { y: along(down) }),
    };
  }
  if (shaky) return { ...shake(durationMs), scale: [{ atMs: 0, value: 1.06, ease }] };
  if (out) return { scale: move(1 + amount, 1) };
  return { scale: move(1, 1 + (closer ? amount : HARDLY)) };
}

/** Small steps that never look the same twice in a row, and the same each time it is worked out. */
function shake(durationMs: number): Keyframes {
  const steps = Math.max(2, Math.ceil(durationMs / SHAKE_EVERY_MS) + 1);
  const wave = (size: number, speed: number, middle: number) =>
    Array.from({ length: Math.min(steps, 200) }, (_, i) => ({
      atMs: Math.min(durationMs, i * SHAKE_EVERY_MS),
      value: middle + size * Math.sin(i * speed),
      ease: "inOut" as const,
    })).filter(({ atMs }, i, all) => !i || atMs > all[i - 1]!.atMs);
  return { x: wave(0.01, 2.1, 0.5), y: wave(0.008, 1.7, 0.5) };
}
