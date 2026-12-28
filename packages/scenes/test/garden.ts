import { Acting } from "../src/act.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import type { Way } from "../src/pose.ts";

const CAST: FilmInput["cast"] = {
  tom: { kind: "person" },
  ivy: { kind: "person", size: 0.8 },
  rusty: { kind: "animal", animal: "fox" },
};
export type ShotInput = FilmInput["shots"][number];
export type DeedInput = NonNullable<ShotInput["does"]>[number];

/** Shots in an empty garden, with what stands in it. */
export function garden(shots: Partial<ShotInput>[], props: object[] = [], cast = CAST) {
  const film = Film.parse({
    title: "Garden",
    cast,
    places: {
      garden: {
        props,
        people: {
          tom: { at: [0, 0], facing: 90 },
          ivy: { at: [3, 0], facing: -90 },
          ...(cast.rusty && { rusty: { at: [0, 4], facing: 90 } }),
        },
      },
    },
    shots: shots.map((shot, i) => ({ id: `s${i}`, place: "garden", seconds: 4, ...shot })),
  });
  const { plan, problems } = planFilm(film);
  return { problems, acting: plan.shots.map((shot) => new Acting(shot)), shots: plan.shots };
}
export const apart = (a: Way, b: Way) => Math.hypot(...a.map((v, i) => v - b[i]!));

/** The farthest that somebody goes from one frame to the next. */
export function longestStep(acting: Acting, who: string) {
  let [most, last] = [0, acting.stand(who, 0)];
  for (let t = 1 / 24; t < acting.shot.seconds; t += 1 / 24) {
    const now = acting.stand(who, t);
    most = Math.max(most, Math.hypot(now.x - last.x, now.z - last.z));
    last = now;
  }
  return most;
}
