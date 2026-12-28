import type {
  AnimatableProp,
  Canvas,
  Clip,
  ClipOf,
  Keyframe,
  OpInput,
  ProjectDoc,
  Track,
} from "@picassio/core";
import { isActiveAt } from "@picassio/core";
import type { ClipBox } from "@picassio/render";

/** Sizes and places on the picture. Everything is in project pixels unless it says otherwise. */

/**
 * The part of a vertical video that stays clear of names, buttons, and descriptions in the big
 * short-video apps, as fractions of the canvas.
 */
export const SAFE = { left: 0.06, top: 0.15, right: 0.18, bottom: 0.35 };
export const isVertical = (canvas: Canvas) => canvas.height > canvas.width;

export type PlacedClip = Exclude<Clip, { type: "audio" } | { type: "caption" }>;
export const isPlaced = (clip: Clip): clip is PlacedClip =>
  clip.type !== "audio" && clip.type !== "caption";

/** Visible clips at a moment, the one on top first. */
export function clipsAt(doc: ProjectDoc, ms: number): { clip: Clip; track: Track }[] {
  return doc.tracks
    .filter((track) => track.kind === "visual" && !track.hidden)
    .flatMap((track) => {
      const clip = track.clips.find((c) => isActiveAt(c, ms));
      return clip ? [{ clip, track }] : [];
    })
    .reverse();
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function contains(box: ClipBox, x: number, y: number, slack = 0): boolean {
  const [dx, dy] = [x - box.x, y - box.y];
  const turn = radians(-box.rotation);
  const across = dx * Math.cos(turn) - dy * Math.sin(turn);
  const down = dx * Math.sin(turn) + dy * Math.cos(turn);
  return Math.abs(across) <= box.width / 2 + slack && Math.abs(down) <= box.height / 2 + slack;
}

export interface Guide {
  axis: "x" | "y";
  at: number;
}

/** Moves a box a little, so that its middle or an edge meets a line worth meeting. */
export function snapBox(box: ClipBox, canvas: Canvas, reach: number, safe: boolean) {
  const turn = radians(box.rotation);
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const half = {
    x: (box.width * cos + box.height * sin) / 2,
    y: (box.width * sin + box.height * cos) / 2,
  };
  const guides: Guide[] = [];
  const along = (axis: "x" | "y") => {
    const length = axis === "x" ? canvas.width : canvas.height;
    const [before, after] = axis === "x" ? [SAFE.left, SAFE.right] : [SAFE.top, SAFE.bottom];
    const edges = safe ? [0, length, before * length, (1 - after) * length] : [0, length];
    const middle = box[axis];
    const options = [
      { line: length / 2, by: length / 2 - middle },
      ...edges.flatMap((line) => [
        { line, by: line - (middle - half[axis]) },
        { line, by: line - (middle + half[axis]) },
      ]),
    ].filter((o) => Math.abs(o.by) <= reach);
    const best = options.sort((a, b) => Math.abs(a.by) - Math.abs(b.by))[0];
    if (!best) return 0;
    guides.push({ axis, at: best.line });
    return best.by;
  };
  return { dx: along("x"), dy: along("y"), guides };
}

/** Straight angles pull a little. `steps` turns in whole steps of 15 degrees. */
export function snapAngle(degrees: number, steps: boolean): number {
  if (steps) return Math.round(degrees / 15) * 15;
  const straight = Math.round(degrees / 90) * 90;
  return Math.abs(degrees - straight) < 3 ? straight : Math.round(degrees * 10) / 10;
}

/**
 * Sets values of a clip at a moment. A value that is animated gets a keyframe there, so the rest of
 * the animation stays.
 */
export function placeOp(
  clip: PlacedClip,
  values: Partial<Record<AnimatableProp, number>>,
  ms: number,
): OpInput {
  const atMs = Math.max(0, Math.round(ms - clip.startMs)) + clip.offsetMs;
  const transform: Record<string, unknown> = {};
  const keyframes: Partial<Record<AnimatableProp, Keyframe[]>> = {};
  for (const [name, value] of Object.entries(values)) {
    const prop = name as AnimatableProp;
    const existing = clip.transform.keyframes[prop];
    if (!existing?.length) {
      transform[prop] = value;
      continue;
    }
    const same = existing.find((k) => k.atMs === atMs);
    keyframes[prop] = [
      ...existing.filter((k) => k !== same),
      { atMs, value, ease: same?.ease ?? "inOut" },
    ].sort((a, b) => a.atMs - b.atMs);
  }
  if (Object.keys(keyframes).length) transform.keyframes = keyframes;
  return { type: "clip.update", clipId: clip.id, patch: { transform } };
}

export type TextClip = ClipOf<"text">;
