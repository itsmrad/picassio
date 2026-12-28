import { Acting } from "../act.ts";
import type { Contact } from "../foley/contacts.ts";
import type { PlannedShot } from "../plan.ts";
import { isRunning, onCourse } from "./course.ts";

const FINE = 1 / 120;

/** Steps while the feet are on the ground, and each jump and landing. */
export function contactsOnCourse(shot: PlannedShot): Contact[] {
  const acting = new Acting(shot);
  const { start, name, runner } = shot.course!;
  if (!shot.cast[runner] || !isRunning(shot.people[runner])) return [];
  const own = { who: runner, do: "run", size: 1, seconds: 0.2 } as const;
  const found: Contact[] = [];
  const add = (at: number, sound: Contact["sound"], louder: number) =>
    found.push({ ...own, at, sound, stuff: "wood", louder });
  const apart = (t: number) => Math.abs(Math.sin(acting.stand(runner, t).walked * 2.6));
  let last = onCourse(name, start);
  for (let t = FINE; t < shot.seconds; t += FINE) {
    const now = onCourse(name, start + t);
    const isInAir = (one: typeof now) => one.k < 1 && !["slide", "hammer"].includes(one.kind);
    if (isInAir(now) && !isInAir(last)) add(t, "rustle", 0);
    else if (!isInAir(now) && isInAir(last)) add(t, "step", 6);
    else if (now.kind === "slide" && now.k < 1 && now.i !== last.i) add(t, "rustle", 4);
    else if (!isInAir(now) && !(now.kind === "slide" && now.k < 1)) {
      const [before, here, after] = [t - FINE, t, t + FINE].map(apart) as [number, number, number];
      if (here > before && here >= after) add(t, "step", 0);
    }
    last = now;
  }
  return found;
}
