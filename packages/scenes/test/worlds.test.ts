import { describe, expect, test } from "vitest";
import { doingAt, dressed, inRanks } from "../src/crowd.ts";
import { isInProp, propBounds } from "../src/fit.ts";
import { Film, planFilm } from "../src/index.ts";
import { PROPS } from "../src/ready.ts";
import { Person, type Prop } from "../src/schema.ts";
import { signsOf, WORLDS } from "../src/worlds/all.ts";
import {
  ball,
  box,
  inParts,
  type Piece,
  type Spot,
  type Way,
  type World,
} from "../src/worlds/blocks.ts";

const all = Object.entries(WORLDS);
/** Everything solid that stands around, each as a thing built of parts, which the sums know. */
const thingsIn = (world: World, isNight = false): Prop[] => {
  const { sides = [], loose = [] } = world.around(isNight);
  return [...sides, ...loose].map(({ pieces, at, turn = 0 }) => ({
    ...{ prop: "built", at, turn, size: 1 },
    parts: pieces.filter((p) => p.shape !== "words" && !isHill(p)) as Prop["parts"],
  }));
};
/** Roads end at the foot of hills, and in woods, further out than anybody sees. */
const isHill = ({ material, size }: Piece) => material === "grass" && size[0] > 9;
const SEEN = 20;
const film = (from: string, own: object = {}) =>
  planFilm(
    Film.parse({
      title: "Test",
      cast: { mia: { kind: "person" }, leo: { kind: "person" } },
      places: {
        here: {
          from,
          people: { mia: { at: [1, 1], facing: "leo" }, leo: { at: [-1, 1], facing: "mia" } },
          ...own,
        },
      },
      shots: [{ id: "a", place: "here", seconds: 2, camera: { size: "wide" } }],
    }),
  );

/** Whether a spot belongs to a single thing, such as the chair of somebody who listens in class. */
const isSeatOf = ({ at }: Spot, [x, , z]: Way) => Math.hypot(at[0] - x, at[1] - z) < 0.3;

describe.each(all)("%s", (name, world) => {
  test("can be told in a story, with a crowd and words of its own", () => {
    expect(film(name).problems).toEqual([]);
    const told = /Words?: ([^.]*)$/.exec(world.about)?.[1]?.split(", ") ?? [];
    expect(signsOf(name).sort()).toEqual(told.sort());
    const words = Object.fromEntries(told.map((sign) => [sign, "HELLO"]));
    const { plan, problems } = film(name, { crowd: 0, words });
    expect(problems).toEqual([]);
    expect(plan.shots[0]!.place).toMatchObject({ crowd: 0, words });
    expect(film(name, { words: { moon: "HELLO" } }).problems.join()).toContain('no words "moon"');
  });

  test("leaves the middle to the story", () => {
    for (const spot of world.spots)
      for (let t = 0; t < 40; t += 0.5) {
        const [x, , z] = doingAt(spot, name, t).at;
        expect(Math.abs(x) < 2 && z > -1 && z < 3, `${name}: ${spot.at} at ${t} s`).toBe(false);
      }
  });

  test("cars have a free road", () => {
    const { passing = [] } = world.around(false);
    const hit = new Set<string>();
    for (const { prop, from } of passing) {
      const { size } = propBounds({ prop });
      const [, high, wide] = size;
      for (let x = -SEEN; x <= SEEN; x += 0.5)
        for (const across of [-0.5, 0, 0.5])
          for (const y of [0.4, 1, high - 0.2]) {
            const point: Way = [x, y, from[2] + across * wide];
            for (const { at, ...it } of thingsIn(world))
              if (isInProp({ at, ...it }, point, 0.1)) hit.add(`${prop} at z ${from[2]}: ${at}`);
          }
      for (const spot of world.spots)
        for (let t = 0; t < 60; t += 0.5) {
          const [x, , z] = doingAt(spot, name, t).at;
          if (Math.abs(z - from[2]) < wide / 2 + 0.5 && Math.abs(x) < SEEN)
            hit.add(`${prop} at z ${from[2]}: whoever starts at ${spot.at}`);
        }
    }
    expect([...hit]).toEqual([]);
  });

  test("nobody walks or stands in a thing", () => {
    const things = [...thingsIn(world), ...film(name).plan.shots[0]!.place.props];
    const hit = new Set<string>();
    for (const [i, spot] of world.spots.entries()) {
      // Who sits is on their seat, and at a table.
      if (["sit", "read", "eat", "write", "type"].includes(spot.doing)) continue;
      if (things.some(({ parts, at }) => parts && isSeatOf(spot, at))) continue;
      for (let t = 0; t < (spot.to ? 60 : 1); t += 0.5) {
        const [x, up, z] = doingAt(spot, name, t).at;
        // Who works behind a counter stands close to it.
        for (const it of things)
          for (const y of [0.6, 1.2, 2])
            if (isInProp(it, [x, up + y, z], spot.to ? 0.3 : 0.12))
              hit.add(
                `${i} ${spot.doing} from ${spot.at}: ${it.at} at ${x.toFixed(1)}, ${z.toFixed(1)}`,
              );
      }
    }
    expect([...hit]).toEqual([]);
  });

  test("has people for its crowd, and things that exist", () => {
    expect(world.spots.length).toBeGreaterThanOrEqual(world.crowd);
    for (const { holds, wears } of world.spots) {
      if (holds) expect(PROPS).toHaveProperty(holds);
      expect(() => Person.parse({ kind: "person", ...wears })).not.toThrow();
    }
    for (const { prop } of world.place.props ?? []) expect(PROPS).toHaveProperty(prop);
    for (const isNight of [false, true])
      for (const { prop } of world.around(isNight).passing ?? [])
        expect(PROPS).toHaveProperty(prop);
  });

  test("tells the names of all words that a story can change", () => {
    const { sides, floor, loose } = world.around(false);
    const pieces = [...(sides ?? []), ...(loose ?? [])].flatMap((it) => it.pieces);
    const names = [...pieces, ...(floor ?? [])].flatMap(
      (p) => (p.shape === "words" && p.name) || [],
    );
    for (const word of names)
      expect(world.about, `${name}: ${word}`).toMatch(new RegExp(`\\b${word}\\b`));
  });

  test("has pieces of a real size only", () => {
    const { sides, floor, loose, litter } = world.around(true);
    const pieces = [...(sides ?? []), ...(loose ?? [])].flatMap((it) => it.pieces);
    for (const { size, at } of [...pieces, ...(floor ?? []), ...(litter ?? [])]) {
      expect(size.every((n) => n > 0)).toBe(true);
      expect(at.every(Number.isFinite)).toBe(true);
    }
  });
});

test("extras look and act the same every time a moment is drawn", () => {
  const spot = WORLDS.square!.spots[0]!;
  expect(dressed(spot, "a/1")).toEqual(dressed(spot, "a/1"));
  expect(dressed(spot, "a/1")).not.toEqual(dressed(spot, "a/2"));
  expect(doingAt(spot, "a/1", 3)).toEqual(doingAt(spot, "a/1", 3));
});

test("somebody who walks stays on the way and never jumps", () => {
  const spot = { at: [-6, -4], to: [6, -4], facing: 0, doing: "walk" } as const;
  let last = doingAt({ ...spot, at: [-6, -4], to: [6, -4] }, "w", 0);
  for (let t = 1 / 24; t < 30; t += 1 / 24) {
    const pose = doingAt({ ...spot, at: [-6, -4], to: [6, -4] }, "w", t);
    expect(Math.abs(pose.at[0])).toBeLessThanOrEqual(6);
    expect(pose.at[2]).toBeCloseTo(-4);
    expect(Math.abs(pose.at[0] - last.at[0])).toBeLessThan(0.1);
    last = pose;
  }
});

test("a long counter cut into parts is as long as before, and loses nothing on it", () => {
  const parts = inParts(
    [box([4, 1, 1], [0, 0.5, 0], "#fff"), ball([1, 1, 1], [1.5, 1, 0], "#fff")],
    [-2, 1, 2],
    [10, 0, -1],
  );
  expect(parts.map((p) => p.at)).toEqual([
    [9.5, 0, -1],
    [11.5, 0, -1],
  ]);
  expect(parts.map((p) => p.pieces.map((it) => [it.shape, it.size[0], it.at[0]]))).toEqual([
    [["box", 3, 0]],
    [
      ["box", 1, 0],
      ["sphere", 1, 0],
    ],
  ]);
});

test("rows of people stand behind each other, look one way, and each has room", () => {
  const { problems, plan } = film("park", {
    ranks: [{ count: 30, at: [0, -5], across: 7, like: { outfit: "armour", hat: "helmet" } }],
  });
  expect(problems).toEqual([]);
  const spots = inRanks(plan.shots[0]!.place.ranks[0]!);
  expect(spots).toHaveLength(30);
  expect(new Set(spots.slice(0, 7).map(({ at }) => at[1]))).toEqual(new Set([-5]));
  for (const [i, a] of spots.entries())
    for (const b of spots.slice(i + 1))
      expect(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1])).toBeGreaterThan(1.5);
  const turned = inRanks({ ...plan.shots[0]!.place.ranks[0]!, count: 8, facing: 90 });
  // They look to the right, so the second row is to the left of the first.
  expect(turned[7]!.at[0]).toBeLessThan(turned[0]!.at[0]);
  expect(dressed(spots[0]!, "a/1")).toMatchObject({ outfit: "armour", hat: "helmet" });
});
