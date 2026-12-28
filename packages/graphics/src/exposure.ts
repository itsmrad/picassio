import type { Stage } from "./stage.ts";

/** How long the shutter of the camera is open for one frame, at 30 frames a second. */
const SHUTTER_MS = 17;
const MOST = 7;

/**
 * Paints something the way a camera sees it: smeared along its way while it moves fast, sharp when it
 * rests. `poseAt` says where it is on a stage, `far` how many pixels lie between two poses, and `paint`
 * draws one pose with a share of its opacity.
 */
export function exposed<Pose>(
  s: Stage,
  poseAt: (s: Stage) => Pose | null,
  far: (a: Pose, b: Pose) => number,
  paint: (pose: Pose, share: number) => void,
) {
  const now = poseAt(s);
  if (!now) return;
  const before = s.soft ? poseAt(s.earlier(SHUTTER_MS)) : null;
  const moved = before ? far(before, now) : 0;
  const count = Math.min(MOST, Math.ceil(moved / (9 * s.u)));
  if (count < 2) return paint(now, 1);
  // Where all of them lie on each other, they are as solid as one.
  const share = 1 - 0.04 ** (1 / count);
  for (let i = count - 1; i >= 0; i--) {
    const pose = poseAt(s.earlier((SHUTTER_MS * i) / (count - 1)));
    if (pose) paint(pose, share);
  }
}
