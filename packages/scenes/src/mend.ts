import { checkFilm } from "./check.ts";
import type { FilmPlan } from "./plan.ts";
import { type Camera, SIZES } from "./schema.ts";

/** From the angle that it has, the nearest first. Then those that show a face. */
const TURNS = [0, 25, -25, 50, -50];
const IN_FRONT = [20, -20, 45, -45];

const faultsOf = (plan: FilmPlan, id: string, camera?: Camera) => {
  const shots = plan.shots.flatMap((shot) =>
    shot.id === id ? [camera ? { ...shot, camera } : shot] : [],
  );
  // The shot is alone here, so what only a whole film can have is not asked.
  const { faults, flaws } = checkFilm({ ...plan, shots });
  const mine = (all: string[]) => all.filter((one) => one.startsWith(`shot ${id}:`)).length;
  return { faults: mine(faults), flaws: mine(flaws) };
};

/**
 * Another distance or angle for a shot whose picture is wrong, as near as possible to what was asked.
 * Nothing if no camera can repair it.
 */
export function mendCamera(plan: FilmPlan, id: string): Pick<Camera, "size" | "angle"> | undefined {
  const shot = plan.shots.find((one) => one.id === id);
  if (!shot || !faultsOf(plan, id).faults) return;
  const { from, to, look, lookTo, over, glimpse, ...camera } = shot.camera;
  const at = SIZES.indexOf(camera.size);
  // Whoever is cut off or hidden needs a wider picture, and whoever is too small a nearer one.
  const sizes = [at, at + 1, at - 1, at + 2, at - 2].flatMap((i) => SIZES[i] ?? []);
  const angles = [...TURNS.map((turn) => camera.angle + turn), ...IN_FRONT];
  for (const size of sizes)
    for (const angle of angles) {
      if (!faultsOf(plan, id, { ...camera, size, angle }).faults) return { size, angle };
    }
  return;
}
