import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Clip, ColorAdjust } from "@picassio/core";
import { round } from "./measure/numbers.ts";

/**
 * What styles have set on the clips of a project. Everything else that is not as it was at the start
 * was set by the person, and a style leaves it alone. Kept by asset, not by clip, so that a clip the
 * person cuts in two stays known. The number is the size before a style moved closer, or 0.
 */
export type Made = Record<string, number>;

export type Shot = Extract<Clip, { type: "video" | "image" }>;
export const isShot = (clip: Clip): clip is Shot => clip.type === "video" || clip.type === "image";

/** Settings of a clip that a style may change. */
export type Setting = "color" | "transition" | "zoom" | "framing";

const UNCHANGED = ColorAdjust.parse({});

/** Names the current value of one setting, or null when nobody has changed it. */
function nameOf(clip: Shot, setting: Setting): string | null {
  const { assetId, color, transitionIn, transform } = clip;
  const zoom = transform.keyframes.scale;
  const values = {
    color: () =>
      isDeepStrictEqual(color, UNCHANGED)
        ? null
        : Object.keys(UNCHANGED).map((key) => round(color[key as keyof ColorAdjust])),
    transition: () => transitionIn && [transitionIn.type, transitionIn.durationMs],
    zoom: () => (zoom?.length ? zoom.map((k) => `${k.atMs}=${round(k.value)}${k.ease}`) : null),
    framing: () => (transform.scale === 1 ? null : [round(transform.scale)]),
  };
  const value = values[setting]();
  return value && `${assetId} ${setting} ${value.join(" ")}`;
}

export function remember(made: Made, clip: Shot, setting: Setting, base = 0) {
  const name = nameOf(clip, setting);
  if (name) made[name] = base;
}

export function byHand(made: Made, clip: Shot, setting: Setting): boolean {
  const name = nameOf(clip, setting);
  return name !== null && !Object.hasOwn(made, name);
}

/** Settings outside the shots: how captions, titles, and graphics look, and how music sounds. */
export type Look = "captions" | "hidden" | "title" | "theme" | "muted" | "level" | "ducking";

/** The database may give the fields of an object back in another order. */
const inOrder = (_: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;
const nameOfLook = (look: Look, value: unknown) =>
  `${look} ${createHash("sha256").update(JSON.stringify(value, inOrder)).digest("base64url").slice(0, 16)}`;

export function rememberLook(made: Made, look: Look, value: unknown) {
  made[nameOfLook(look, value)] = 0;
}
export const madeLook = (made: Made, look: Look, value: unknown) =>
  Object.hasOwn(made, nameOfLook(look, value));
/** Whether a style has set this anywhere in the project. */
export const madeAny = (made: Made, look: Look) =>
  Object.keys(made).some((name) => name.startsWith(`${look} `));

/** The size of a clip before a style moved closer. */
export function sizeBefore(made: Made, clip: Shot): number {
  const name = nameOf(clip, "framing");
  return (name && made[name]) || clip.transform.scale;
}

/** Whether a piece that a style cut off still only differs from the clip before it by the style. */
export function untouched(made: Made, before: Shot, piece: Shot): boolean {
  const byStyle = (clip: Shot) => {
    const { scale: _, ...keyframes } = clip.transform.keyframes;
    const fades = { fadeInMs: 0, fadeOutMs: 0, transitionIn: null };
    const place = { id: "", startMs: 0, durationMs: 0, inMs: 0, offsetMs: 0 };
    return { ...clip, ...place, ...fades, transform: { ...clip.transform, scale: 1, keyframes } };
  };
  const [ends, begins] = [before, piece] as Array<{ fadeOutMs?: number; fadeInMs?: number }>;
  return (
    !ends!.fadeOutMs &&
    !begins!.fadeInMs &&
    !piece.transitionIn &&
    !byHand(made, before, "zoom") &&
    !byHand(made, piece, "zoom") &&
    Math.abs(sizeBefore(made, before) - sizeBefore(made, piece)) < 1e-3 &&
    isDeepStrictEqual(byStyle(before), byStyle(piece))
  );
}
