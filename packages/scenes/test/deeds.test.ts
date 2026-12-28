import * as THREE from "three";
import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { handAt } from "../src/deeds/limbs.ts";
import { gripOf } from "../src/deeds/things.ts";
import { buildFigure } from "../src/figure.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import type { Way } from "../src/pose.ts";

const CAST: FilmInput["cast"] = {
  tom: { kind: "person" },
  ivy: { kind: "person", size: 0.8 },
  rusty: { kind: "animal", animal: "fox" },
};
type ShotInput = FilmInput["shots"][number];
/** Shots in an empty garden, with what stands in it. */
export function garden(shots: Partial<ShotInput>[], props: object[] = []) {
  const film = Film.parse({
    title: "Garden",
    cast: CAST,
    places: {
      garden: {
        props,
        people: {
          tom: { at: [0, 0], facing: 90 },
          ivy: { at: [3, 0], facing: -90 },
          rusty: { at: [0, 4], facing: 90 },
        },
      },
    },
    shots: shots.map((shot, i) => ({ id: `s${i}`, place: "garden", seconds: 4, ...shot })),
  });
  const { plan, problems } = planFilm(film);
  return { problems, acting: plan.shots.map((shot) => new Acting(shot)), shots: plan.shots };
}
const apart = (a: Way, b: Way) => Math.hypot(...a.map((v, i) => v - b[i]!));

test("the hand is where the drawing has it, for all kinds of bodies and poses", () => {
  const { acting } = garden(
    [
      {
        does: [
          { who: "tom", do: "pick-up", to: "apple", at: 1 },
          { who: "rusty", do: "pick-up", to: "bone", at: 1 },
        ],
      },
    ],
    [
      { prop: "apple", id: "apple", at: [1.4, 0, 0.2] },
      { prop: "bone", id: "bone", at: [2, 0, 4] },
    ],
  );
  for (const id of ["tom", "rusty", "ivy"]) {
    const figure = acting[0]!.shot.cast[id]!;
    const body = buildFigure(figure);
    for (const t of [0.3, 1.2, 1.57, 1.9, 3]) {
      const pose = acting[0]!.pose(id, t);
      body.show(pose);
      body.root.updateMatrixWorld(true);
      const { x, y, z } = body.hand.getWorldPosition(new THREE.Vector3());
      expect(apart(handAt(figure, pose), [x, y, z])).toBeLessThan(0.03);
    }
  }
});

test("at the contact the hand is at the thing, and then the thing goes with the hand", () => {
  const { acting, shots, problems } = garden(
    [{ does: [{ who: "tom", do: "pick-up", to: "apple", at: 1 }] }, {}],
    [{ prop: "apple", id: "apple", at: [2.4, 0, 0.6] }],
  );
  expect(problems).toEqual([]);
  const [first, next] = acting as [Acting, Acting];
  const { contact } = shots[0]!.does[0]!;
  const at = first.prop("apple", contact!).at;
  expect(at[1]).toBeCloseTo(0, 1);
  const hand = handAt(first.shot.cast.tom!, first.pose("tom", contact!));
  expect(
    apart(hand, [at[0], at[1] + gripOf({ prop: "apple", at: [0, 0, 0], turn: 0, size: 1 }), at[2]]),
  ).toBeLessThan(0.12);
  expect(first.prop("apple", 3.5).at[1]).toBeGreaterThan(0.9);
  // In the next shot he still has it.
  expect(next.things.held("tom", 0)?.id).toBe("apple");
});
