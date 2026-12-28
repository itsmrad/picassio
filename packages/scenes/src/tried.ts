import type { PlannedShot } from "./plan.ts";

/** Works on one shot. If that breaks, it says in which shot and why, and the rest of the film goes on. */
export function tried<T>(
  shot: PlannedShot,
  say: (problem: string) => void,
  work: () => T,
  otherwise: T,
): T {
  try {
    return work();
  } catch (error) {
    const does = shot.does.map((d) => `${d.who} does ${d.do}`).join(", ") || "it has no deeds";
    const why = error instanceof Error ? error.message : String(error);
    say(
      `shot ${shot.id}: what happens in it cannot be worked out: ${does} (${why}). Change or take out one of these deeds.`,
    );
    return otherwise;
  }
}
