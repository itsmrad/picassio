import { Acting } from "./act.ts";
import { facesAt } from "./check.ts";
import { type FilmPlan, FPS } from "./plan.ts";

/** Of the height of the picture: smaller is hard to read as a small picture, and larger is cut off. */
const [SMALL, LARGE] = [0.1, 0.42];
const MOMENTS = [0.35, 0.6, 0.85];

/** The moment, in seconds, at which somebody's face is largest and whole. It suits the cover of the film. */
export function coverMoment({ shots, shape }: Pick<FilmPlan, "shots" | "shape">) {
  let best: { at: number; who: string; high: number } | undefined;
  for (const shot of shots) {
    const acting = new Acting(shot);
    for (const k of MOMENTS) {
      const t = k * shot.seconds;
      const faces = facesAt(shot, acting, shape, t).filter(({ fault }) => fault?.kind !== "out");
      const largest = faces.toSorted((a, b) => b.high - a.high)[0];
      if (!largest || largest.fault || largest.high < SMALL || largest.high > LARGE) continue;
      // A crowd is hard to read, and a neighbour cut in half looks like a mistake.
      if (faces.length > 3 || faces.some(({ isHalf }) => isHalf)) continue;
      if (best && best.high >= largest.high) continue;
      best = { at: shot.from / FPS + t, who: largest.id, high: largest.high };
    }
  }
  return best;
}
