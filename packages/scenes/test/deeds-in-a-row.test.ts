import { expect, test } from "vitest";
import { type DeedInput, garden, longestStep } from "./garden.ts";

/** Several deeds in one shot, and over a cut: what one leaves behind is where the next begins. */

const tom = (does: Omit<DeedInput, "who">[], props: object[] = [], more: object = {}) =>
  garden([{ only: ["tom"], does: does.map((d) => ({ who: "tom", ...d })), ...more }], props);
const apple = (x: number) => ({ prop: "apple", id: "apple", at: [x, 0, 0] });

test("what somebody has in their hand already can be used, also after a cut", () => {
  const props = [{ prop: "crate", id: "crate", at: [1.5, 0, 0] }];
  for (const next of ["carry", "pull", "push", "take", "pick-up"] as const) {
    const again = { do: next, thing: "crate", to: next === "carry" ? [-3, 0] : undefined, at: 1.6 };
    const { acting, problems } = tom(
      [{ do: "pick-up", thing: "crate", at: 0.2 }, again as DeedInput],
      props,
    );
    expect(problems, next).toEqual([]);
    for (let t = 0; t < 4; t += 0.1) acting[0]!.pose("tom", t);
    expect(acting[0]!.things.held("tom", 3.9)?.id, next).toBe("crate");
  }
  const once = { only: ["tom"], does: [{ who: "tom", do: "pick-up", thing: "crate", at: 0.2 }] };
  const { acting } = garden([once, once] as never, props);
  expect(acting[1]!.pose("tom", 0.8).at[0]).toBeTypeOf("number");
  const holds = { people: { tom: { holds: "gift" } } };
  const held = tom([{ do: "carry", thing: "gift", to: [2, 2], at: 0.3 }], [], holds);
  expect(held.acting[0]!.stand("tom", 3.9).z).toBeCloseTo(2);
});

test("two people can reach for what the other one holds", () => {
  const { acting } = garden([
    {
      people: { tom: { holds: "apple" }, ivy: { holds: "ball" } },
      does: [
        { who: "tom", do: "pick-up", thing: "ball", at: 1 },
        { who: "ivy", do: "pick-up", thing: "apple", at: 1 },
      ],
    },
  ]);
  expect(acting[0]!.things.held("tom", 3)?.prop.prop).toBe("ball");
  expect(acting[0]!.things.held("ivy", 3)?.prop.prop).toBe("apple");
  expect(acting[0]!.pose("tom", 1.5).at[0]).toBeTypeOf("number");
});

test("two people can walk to each other at the same moment", () => {
  const { acting } = garden([
    {
      does: [
        { who: "tom", do: "walk", to: "ivy", at: 0 },
        { who: "ivy", do: "walk", to: "tom", at: 0 },
      ],
    },
  ]);
  expect(acting[0]!.stand("tom", 3).x).toBeCloseTo(0.75);
});

test("nobody jumps to a thing because something else comes before it", () => {
  const pick = { do: "pick-up", thing: "apple", at: 2 } as const;
  const looks = tom([{ do: "look", to: "camera", at: 1.9 }, pick], [apple(4)]);
  expect(longestStep(looks.acting[0]!, "tom")).toBeLessThan(0.2);
  // At the very first frame they are where the second one has them.
  const soon = tom([{ ...pick, at: 0.2 }], [apple(4)]);
  expect(longestStep(soon.acting[0]!, "tom")).toBeLessThan(0.3);
});

test("the way to a thing begins where the last way has ended, whoever asks first", () => {
  const does = [
    { do: "walk", to: [-3, 0], at: 0, for: 1.2 },
    { do: "pick-up", thing: "apple", at: 3 },
  ] as Omit<DeedInput, "who">[];
  const [one, two] = [0, 1].map(() => tom(does, [apple(2)]).acting[0]!);
  expect(longestStep(one!, "tom")).toBeLessThan(0.25);
  two!.stand("tom", 3.5);
  for (const t of [0.5, 1.5, 2.5, 3]) expect(two!.stand("tom", t)).toEqual(one!.stand("tom", t));
});

test("a thing without an id is one thing, and not one in the hand and one on the floor", () => {
  const { acting, shots } = tom(
    [{ do: "pick-up", thing: "apple", at: 0.5 }],
    [{ prop: "apple", at: [1, 0, 0], size: 1.4, colour: "#00ff00" }],
  );
  const [one] = acting[0]!.things.all.values();
  expect(one!.prop).toMatchObject({ size: 1.4, colour: "#00ff00" });
  // What is among the props with this id is drawn once, and goes along.
  expect(shots[0]!.place.props.map((p) => p.id)).toEqual([one!.id]);
  const top = { prop: "crate", at: [1.6, 0, 0] };
  const up = tom([{ do: "climb", to: "crate", at: 0.2 }], [top]);
  expect(up.acting[0]!.stand("tom", 3).up).toBeGreaterThan(0.5);
});

test("a way that hangs on itself ends, and the shot is named", () => {
  const sneak = (who: string, to: string) => ({ who, do: "sneak", to, at: 0 }) as const;
  const both = garden([{ does: [sneak("tom", "ivy"), sneak("ivy", "tom")] }]);
  expect(both.problems).toEqual([]);
  const [a, b] = [both.acting[0]!.stand("tom", 3.5), both.acting[0]!.stand("ivy", 3.5)];
  expect(b.x - a.x).toBeCloseTo(1.5);
  const own = [
    { does: [{ who: "tom", do: "pick-up", thing: "apple", at: 0.2 }] },
    { people: { tom: { facing: "apple" } } },
    { does: [{ who: "tom", do: "turn", to: "apple", at: 1 }] },
  ];
  const { problems, acting } = garden(own as never, [apple(1)]);
  expect(problems.join("\n")).toContain('shot s1: tom faces "apple", which is in their own hand');
  expect(problems.join("\n")).toContain('shot s2: tom does turn to "apple", which is in their own');
  for (const one of acting) expect(one.pose("tom", 2).yaw).toBeTypeOf("number");
});
