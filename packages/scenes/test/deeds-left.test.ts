import { expect, test } from "vitest";
import type { Way } from "../src/pose.ts";
import { type DeedInput, garden } from "./garden.ts";

/** What is left after a deed: who looks where, what lies where, and what is in which hand. */

type Own = Omit<DeedInput, "who">;
const tom = (does: Own[], props: object[] = [], more: object = {}) =>
  garden([{ only: ["tom"], does: does.map((d) => ({ who: "tom", ...d })), ...more }], props);
const both = (does: DeedInput[], people: object = {}, props: object[] = []) =>
  garden([{ only: ["tom", "ivy"], does, people } as never], props).acting[0]!;
const apple = (at: Way) => ({ prop: "apple", id: "apple", at });
const table = { prop: "table", id: "table", at: [2, 0, 0] };

test("whoever was given something goes where they look, and can turn away", () => {
  const give: DeedInput = { who: "tom", do: "give", to: "ivy", at: 0.3 };
  const people = { tom: { holds: "gift" } };
  const goes = both([give, { who: "ivy", do: "walk", to: [8, 0], at: 2, for: 1.5 }], people);
  expect(Math.sin(goes.stand("ivy", 1.2).yaw)).toBeLessThan(-0.9);
  expect(Math.sin(goes.stand("ivy", 2.8).yaw)).toBeGreaterThan(0.9);
  const turns = both([give, { who: "ivy", do: "turn", to: 0, at: 2 }], people);
  expect(Math.cos(turns.stand("ivy", 3).yaw)).toBeCloseTo(1);
});

test("whoever lies or hides stands up before they go to the next thing", () => {
  const props = [{ prop: "crate", id: "crate", at: [1, 0, 1] }, apple([-4, 0, 0])];
  for (const first of [{ do: "trip" }, { do: "faint" }, { do: "hide", to: "crate" }] as Own[]) {
    const pick = { do: "pick-up", thing: "apple", at: 4.5 } as const;
    const [one] = tom([{ ...first, at: 0.1 }, pick], props, { seconds: 6 }).acting;
    const flat = one!.pose("tom", 1.9);
    expect(Math.abs(flat.lean) > 1 || flat.at[1] < -0.5, first.do).toBe(true);
    for (let t = 2; t < 4.4; t += 0.05) {
      const { pace, lean, at } = one!.pose("tom", t);
      if (pace > 0.2)
        expect(Math.abs(lean) + Math.abs(Math.min(0, at[1])), first.do).toBeLessThan(0.5);
    }
  }
});

test("nothing comes to rest in the air", () => {
  const last = (does: Own[], id: string, props: object[], more = {}) => {
    const [one] = tom(does, props, more).acting;
    return one!.things.where(one!.things.all.get(id)!, 3.9).at;
  };
  const ball = { people: { tom: { holds: "ball" } } };
  expect(last([{ do: "kick", thing: "ball", at: 1 }], "tom/ball", [], ball)[1]).toBeLessThan(0.15);
  const onTable = [table, apple([2, 1.1, 0])];
  for (const what of ["push", "kick"] as const)
    expect(last([{ do: what, thing: "apple", at: 1 }], "apple", onTable)[1], what).toBeLessThan(
      0.15,
    );
  for (const prop of ["window", "door", "tree"]) {
    const wall = [{ prop, id: "it", at: [4, prop === "window" ? 1.2 : 0, 0] }];
    const at = last([{ do: "throw", to: "it", at: 0.5 }], "tom/ball", wall, ball);
    expect(at[1], prop).toBeLessThan(0.15);
  }
  expect(last([{ do: "throw", to: [4, 3, 0], at: 0.5 }], "tom/ball", [], ball)[1]).toBeLessThan(
    0.15,
  );
  // What is thrown onto a table stays there, and what stands on the floor slides on it.
  expect(
    last([{ do: "throw", to: "table", at: 0.5 }], "tom/ball", [table], ball)[1],
  ).toBeGreaterThan(1);
  const crate = [{ prop: "crate", id: "crate", at: [2, 0, 0] }];
  expect(last([{ do: "push", thing: "crate", at: 1 }], "crate", crate)).toMatchObject([
    expect.closeTo(3.8),
    expect.closeTo(0),
    expect.closeTo(0),
  ]);
});

test("a throw that the cut ends has landed in the next shot", () => {
  const { shots } = garden([
    {
      ...{ seconds: 1, only: ["tom"], people: { tom: { holds: "ball" } } },
      does: [{ who: "tom", do: "throw", to: [6, 0], at: 0.2 }],
    },
    { only: ["tom"] },
  ]);
  const [ball] = shots[1]!.place.props;
  expect(ball!.at[0]).toBeCloseTo(6);
  expect(ball!.at[1]).toBeLessThan(0.15);
});

test("one hand holds one thing", () => {
  const count = (one: ReturnType<typeof both>, who: string) =>
    [...one.things.all.values()].filter((thing) => {
      const { by, hidden, left } = thing.states.findLast(({ t }) => t <= 2.4)!;
      return by === who && !hidden && left > 0;
    }).length;
  const people = { tom: { holds: "gift" }, ivy: { holds: "cup" } };
  const give: DeedInput = { who: "tom", do: "give", to: "ivy", at: 0.3 };
  expect(count(both([give], people), "ivy")).toBe(1);
  const eat: DeedInput = { who: "ivy", do: "eat", thing: "apple", at: 0.3, for: 3 };
  expect(count(both([eat], people, [apple([4, 0, 0])]), "ivy")).toBe(1);
});

test("whoever digs uses the shovel that is there", () => {
  const shovel = { prop: "shovel", id: "spade", at: [1, 0, 0] };
  const dig = { do: "dig", at: 2, for: 1.9 } as const;
  for (const first of [[], [{ do: "pick-up", thing: "spade", at: 0.3 }]] as Own[][]) {
    const [one] = tom([...first, dig], [shovel]).acting;
    expect([...one!.things.all.keys()]).toEqual(["spade"]);
    expect(one!.things.held("tom", 2.5)?.id).toBe("spade");
    expect(one!.things.held("tom", 0)?.id).toBe(first.length ? undefined : "spade");
  }
});

test("a way that nobody can go in the time is a problem, and says what to do", () => {
  const props = [apple([1, 0, 0])];
  const does = (at: number): Own[] => [
    { do: "pick-up", thing: "apple", at: 0.2 },
    { do: "put-down", to: [-4, 0], at },
  ];
  expect(tom(does(1.5), props).problems.join()).toContain(
    "shot s0: tom has 0.2s to go 3.0 blocks and put-down",
  );
  expect(tom(does(2.8), props).problems).toEqual([]);
});

test("two people who hug each other meet once, whoever is asked first", () => {
  const does: DeedInput[] = [
    { who: "tom", do: "hug", to: "ivy", at: 1.5 },
    { who: "ivy", do: "hug", to: "tom", at: 1.5 },
  ];
  const [a, b, one] = [both(does), both(does), both(does.slice(0, 1))];
  a.stand("tom", 2);
  const [ivy, them] = [b.stand("ivy", 2), a.stand("ivy", 2)];
  expect(ivy).toEqual(them);
  const wide = (acting: typeof a) => {
    const [p, q] = [acting.stand("tom", 2.2), acting.stand("ivy", 2.2)];
    return Math.hypot(p.x - q.x, p.z - q.z);
  };
  expect(wide(a)).toBeCloseTo(wide(one), 1);
});
