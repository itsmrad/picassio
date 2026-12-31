import type { AnimatableProp, Canvas, Clip, OpInput } from "@picassio/core";

/** Brings the picture closer to a face, for somebody who talks into a camera. Pure. */

/** The usual face of a recording, as fractions of its picture. */
export interface FaceSpot {
  x: number;
  y: number;
  h: number;
}

/**
 * Head and shoulders: the face is this part of the frame's height, and its middle lies here, which
 * leaves room for a title above the hair.
 */
const FACE_HEIGHT = 0.23;
const AT = { x: 0.5, y: 0.385 };
/** Closer than this, an ordinary recording is too soft to look at. */
const MOST = 2.6;

type Picture = Extract<Clip, { type: "video" | "image" }>;
const round = (value: number) => Math.round(value * 1e4) / 1e4;

/**
 * The clip with the face large enough, `by` times closer than usual. It goes on following a person who
 * was followed, and never shows the edge of the picture.
 */
export function closer(
  clip: Picture,
  by: number,
  source: { width: number; height: number },
  canvas: Pick<Canvas, "width" | "height">,
  face?: FaceSpot,
): OpInput {
  const { transform } = clip;
  const cover = Math.max(canvas.width / source.width, canvas.height / source.height);
  /** How large the picture is, where 1 is the frame, at scale 1. */
  const size = {
    x: (source.width * cover) / canvas.width,
    y: (source.height * cover) / canvas.height,
  };
  const now = transform.scale;
  const tight = face ? Math.max(1, FACE_HEIGHT / (face.h * size.y * now)) : 1;
  const grow = Math.max(1, Math.min(MOST / now, tight * by));
  const spot = (axis: "x" | "y") =>
    face ? transform[axis] + (face[axis] - 0.5) * size[axis] * now : AT[axis];
  const from = { x: spot("x"), y: spot("y") };
  const moved = (axis: "x" | "y", value: number) => {
    const wanted = AT[axis] + (value - from[axis]) * grow;
    const spare = Math.max(0, (size[axis] * now * grow - 1) / 2);
    return round(Math.min(0.5 + spare, Math.max(0.5 - spare, wanted)));
  };
  const keyframes = Object.fromEntries(
    (["x", "y", "scale"] satisfies AnimatableProp[]).flatMap((prop) => {
      const frames = transform.keyframes[prop];
      const change = (value: number) =>
        prop === "scale" ? round(value * grow) : moved(prop, value);
      return frames?.length ? [[prop, frames.map((k) => ({ ...k, value: change(k.value) }))]] : [];
    }),
  );
  return {
    type: "clip.update",
    clipId: clip.id,
    patch: {
      transform: {
        x: moved("x", transform.x),
        y: moved("y", transform.y),
        scale: round(now * grow),
        ...(Object.keys(keyframes).length && { keyframes }),
      },
    },
  };
}
