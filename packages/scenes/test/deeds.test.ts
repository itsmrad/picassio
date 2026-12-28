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

const at = (shot: ReturnType<typeof garden>["acting"][number], id: string, t: number) =>
  shot.things.where(shot.things.all.get(id)!, t);

test("a hole is dug, stays in the next shot, and is closed when something is buried", () => {
  const { acting, problems } = garden([
    { does: [{ who: "tom", do: "dig", to: [1.4, 0], at: 0.2, for: 3 }] },
    {},
    { does: [{ who: "tom", do: "bury", thing: "key", to: [1.4, 0], at: 0.2, for: 3 }] },
    {},
  ]);
  expect(problems).toEqual([]);
  const [dug, after, buried, last] = acting;
  expect(dug!.things.grounds(0)).toEqual([]);
  expect(dug!.things.grounds(4)[0]!.deep).toBeCloseTo(1);
  expect(after!.things.grounds(0)[0]).toMatchObject({ deep: 1, closed: 0 });
  expect(buried!.things.grounds(4)[0]!.closed).toBeCloseTo(1);
  expect(last!.things.grounds(0)[0]!.closed).toBeCloseTo(1);
});

test("food that is eaten is gone, also in the next shot", () => {
  const { acting, shots } = garden(
    [{ does: [{ who: "rusty", do: "eat", thing: "meat", at: 0.5, for: 2 }] }, {}],
    [{ prop: "meat", id: "meat", at: [1.5, 0, 4] }],
  );
  const { contacts } = shots[0]!.does[0]!;
  const left = [0, ...contacts!.map((c) => c + 0.05)].map((t) => at(acting[0]!, "meat", t).left);
  expect(left).toEqual([...left].sort((a, b) => b - a));
  expect([left[0], left.at(-1)]).toEqual([1, 0]);
  expect(shots[1]!.place.props).toEqual([]);
});

test("whoever gets something has it from the contact on, and still in the next shot", () => {
  const { acting, shots } = garden([
    { people: { tom: { holds: "gift" } }, does: [{ who: "tom", do: "give", to: "ivy", at: 0.5 }] },
    {},
  ]);
  const { contact } = shots[0]!.does[0]!;
  expect(acting[0]!.things.held("tom", contact! - 0.05)?.prop.prop).toBe("gift");
  expect(acting[0]!.things.held("ivy", contact! + 0.05)?.prop.prop).toBe("gift");
  expect(acting[1]!.things.held("tom", 0)).toBeUndefined();
  expect(acting[1]!.things.held("ivy", 0)?.prop.prop).toBe("gift");
});

test("a deed with something that is nowhere is a problem", () => {
  const { problems } = garden([{ does: [{ who: "tom", do: "pick-up", to: "crown-9", at: 0.5 }] }]);
  expect(problems.join()).toContain('tom does pick-up with "crown-9", which is not there');
});

test("no body jumps from one frame to the next", () => {
  const props = [
    { prop: "crate", id: "crate", at: [1.6, 0, 0] as Way },
    { prop: "table", id: "table", at: [1, 0, 0.4] as Way },
  ];
  const deeds: NonNullable<ShotInput["does"]>[number][] = [
    { who: "tom", do: "dig", at: 0.5, for: 3 },
    { who: "tom", do: "bury", thing: "key", to: [1, 0.5], at: 0.5, for: 3 },
    { who: "tom", do: "write", to: [1, 0.4], at: 0.5, for: 2.5 },
    { who: "tom", do: "carry", thing: "crate", to: [-2, 1], at: 0.5, for: 2.5 },
    { who: "tom", do: "push", thing: "crate", to: [3, 0], at: 0.5, for: 2 },
    { who: "tom", do: "climb", to: "crate", at: 0.5, for: 2 },
    { who: "tom", do: "hide", to: "crate", at: 0.5, for: 2 },
    { who: "tom", do: "turn", to: -90, at: 0.5, for: 1 },
    { who: "tom", do: "walk", to: [-2, 2], at: 0.5 },
    { who: "tom", do: "raise-arms", at: 0.5, for: 1 },
    { who: "tom", do: "wave", at: 0.5, for: 1 },
    { who: "rusty", do: "dig", at: 0.5, for: 3 },
  ];
  const unit = (way: Way) => way.map((v) => v / Math.hypot(...way)) as Way;
  for (const deed of deeds) {
    const { who, do: what } = deed;
    const [one] = garden([{ does: [deed] }], props).acting as [Acting];
    let old = one.pose(who, 0);
    for (let t = 1 / 60; t < 4; t += 1 / 60) {
      const pose = one.pose(who, t);
      const moved = Math.max(
        apart(pose.at, old.at),
        apart(pose.head, old.head),
        // Arms are quicker than the rest.
        apart(unit(pose.armL), unit(old.armL)) * 0.7,
        apart(unit(pose.armR), unit(old.armR)) * 0.7,
        ...(["yaw", "lean", "tilt"] as const).map((key) => Math.abs(pose[key] - old[key])),
        Math.abs((pose.bend ?? 0) - (old.bend ?? 0)),
      );
      expect(moved, `${what} at ${t.toFixed(2)}`).toBeLessThan(0.3);
      old = pose;
    }
  }
});

test("somebody can push what they already hold, without end", () => {
  const { acting } = garden([
    {
      people: { tom: { holds: "ball" } },
      does: [{ who: "tom", do: "push", thing: "ball", at: 1 }],
    },
  ]);
  expect(acting[0]!.pose("tom", 1.2).at[0]).toBeTypeOf("number");
});
