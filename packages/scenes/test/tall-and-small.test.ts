import * as THREE from "three";
import { expect, test } from "vitest";
import type { Acting } from "../src/act.ts";
import { handAt } from "../src/deeds/limbs.ts";
import { buildFigure } from "../src/figure.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { garden, type ShotInput } from "./garden.ts";

/** Tall and small people, from one shot to the next and next to each other. */

test("people are as high in every shot until the story changes it", () => {
  const people = { tom: { at: [0, 0] as [number, number] } };
  const { plan, problems } = planFilm(
    Film.parse({
      title: "Heights",
      cast: { tom: { kind: "person" } },
      places: { street: { people }, home: { people: { tom: { at: [0, 0], size: 1.3 } } } },
      shots: [
        { id: "a", place: "street", seconds: 2 },
        { id: "b", place: "home", seconds: 2 },
        { id: "c", place: "street", seconds: 2, does: [{ who: "tom", do: "grow", times: 2 }] },
        { id: "d", place: "home", seconds: 2 },
      ],
    } satisfies FilmInput),
  );
  expect(problems).toEqual([]);
  expect(plan.shots.map((shot) => shot.cast.tom!.size)).toEqual([1.3, 1.3, 1.3, 2.6]);
});

test("the feet of whoever bends down stay on the floor", () => {
  const deeds: Record<string, object> = {
    "pick-up": { thing: "apple" },
    give: { to: "ivy", thing: "ball" },
    hug: { to: "ivy" },
    crouch: {},
    dig: { to: [1, 0] },
  };
  for (const look of ["classic", "big-head"] as const)
    for (const size of [1, 2])
      for (const [deed, more] of Object.entries(deeds)) {
        const { acting } = garden(
          [{ does: [{ who: "tom", do: deed, at: 0.2, ...more }] } as unknown as Partial<ShotInput>],
          [{ prop: "apple", id: "apple", at: [1, 0, 0.6] }],
          { tom: { kind: "person", look, size }, ivy: { kind: "person", look, size: 0.5 } },
        );
        const built = buildFigure(acting[0]!.shot.cast.tom!);
        let lowest = 0;
        for (let t = 0; t < 4; t += 0.1) {
          built.show(acting[0]!.pose("tom", t));
          built.root.updateMatrixWorld(true);
          lowest = Math.min(lowest, new THREE.Box3().setFromObject(built.root, true).min.y / size);
        }
        expect(lowest, `${look} ${size} ${deed}`).toBeGreaterThan(-0.1);
      }
});

test("the hand is still at the thing, also after somebody grew", () => {
  for (const look of ["classic", "big-head"] as const)
    for (const does of [
      [{ who: "tom", do: "pick-up", thing: "apple", at: 2 }],
      [
        { who: "tom", do: "grow", times: 1.6, at: 0 },
        { who: "tom", do: "pick-up", thing: "apple", at: 2 },
      ],
    ]) {
      const { acting } = garden(
        [{ does } as unknown as Partial<ShotInput>],
        [{ prop: "apple", id: "apple", at: [2, 0, 0] }],
        { tom: { kind: "person", look }, ivy: { kind: "person" } },
      );
      const one = acting[0] as Acting;
      const deed = one.of("tom").at(-1)!;
      const c = deed.at + deed.for * 0.45;
      let near = 9;
      for (let t = c - 0.4; t < c + 0.4; t += 0.02) {
        const pose = one.pose("tom", t);
        const apple = one.things.where(one.things.all.get("apple")!, deed.at).at;
        const hand = handAt(one.shot.cast.tom!, pose);
        near = Math.min(near, Math.hypot(...hand.map((v, i) => v - apple[i]!)));
      }
      expect(near, `${look}, ${does.length} deeds`).toBeLessThan(0.45);
    }
});
