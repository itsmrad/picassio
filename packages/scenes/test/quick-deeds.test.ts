import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";

type Shot = Partial<FilmInput["shots"][number]>;
/** Bruno looks at a roti in the garden, takes it, and has plans with it. */
function bruno(shots: Shot[]) {
  const film = Film.parse({
    title: "Bruno",
    cast: { bruno: { kind: "animal", animal: "dog" } },
    places: {
      garden: {
        props: [{ id: "roti", prop: "cake", at: [1.5, 0, 0] }],
        people: { bruno: { at: [0, 0], facing: "roti" } },
      },
    },
    shots: shots.map((shot, i) => ({ id: `s${i}`, place: "garden", seconds: 1.5, ...shot })),
  });
  const { plan, problems } = planFilm(film);
  return { problems, acting: plan.shots.map((shot) => new Acting(shot)) };
}
const picksUp: Shot = { does: [{ who: "bruno", do: "pick-up", thing: "roti", at: 0.2 }] };
const buries = (more = {}): Shot => ({
  does: [{ who: "bruno", do: "bury", thing: "roti", to: [1, 0], at: 0, ...more }],
});

test("whoever looks at a thing and takes it still looks the same way after the cut", () => {
  const { problems, acting } = bruno([picksUp, {}, {}]);
  expect(problems).toEqual([]);
  expect(acting[1]!.things.held("bruno", 0)?.id).toBe("roti");
  for (const one of acting) expect(one.pose("bruno", 0).yaw).toBeCloseTo(Math.PI / 2);
});

test("a thing is under its mound at the end of every shot from 0.7 seconds, and stays there", () => {
  for (const seconds of [0.7, 0.8, 1, 1.3, 1.5, 2, 3])
    for (const more of [{}, { for: seconds }]) {
      const { problems, acting } = bruno([picksUp, { ...buries(more), seconds }, {}, {}]);
      expect(problems).toEqual([]);
      const [, shot, next, last] = acting;
      const end = shot!.shot.seconds;
      const [ground] = shot!.things.grounds(end);
      expect(ground!.closed, `${seconds}s`).toBeGreaterThan(0.95);
      const roti = shot!.things.all.get("roti")!;
      expect(shot!.things.where(roti, end).size).toBeLessThan(0.01);
      for (const after of [next!, last!]) {
        expect(after.things.grounds(0)[0]!.closed).toBeGreaterThan(0.95);
        expect(after.things.held("bruno", 0)).toBeUndefined();
        expect(after.shot.place.props.some((p) => p.id === "roti")).toBe(false);
      }
    }
});

test("a deed that has no time is a problem that says the smallest length", () => {
  const { problems } = bruno([picksUp, { ...buries({ at: 0.5 }), seconds: 0.8 }]);
  expect(problems).toEqual([
    "shot s1: bruno does bury at 0.5s and needs 0.7s, but the shot ends at 0.8s. Make the shot at least 1.2s long, or let it begin earlier.",
  ]);
  expect(bruno([{ ...picksUp, seconds: 1 }]).problems).toEqual([]);
});

test("a hole that is dug again where one was closed starts from the top", () => {
  const dig: Shot = { does: [{ who: "bruno", do: "dig", to: [1, 0], at: 0, for: 2 }], seconds: 2 };
  const { acting } = bruno([picksUp, buries(), dig]);
  const [first] = acting[2]!.of("bruno")[0]!.contacts!;
  expect(acting[2]!.things.grounds(first! + 0.02)[0]!.deep).toBeLessThan(0.4);
});

test("what cannot be worked out is a problem that names the shot", () => {
  const shots = [{}, { does: [{ who: "bruno", do: "jump", at: 0.2 }] } as Shot, {}];
  const real = Acting.prototype.pose;
  Acting.prototype.pose = function (...given) {
    if (this.of("bruno").length) throw new RangeError("Maximum call stack size exceeded");
    return real.apply(this, given);
  };
  try {
    const { problems } = bruno(shots);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^shot s1: .*bruno does jump.*Maximum call stack/);
  } finally {
    Acting.prototype.pose = real;
  }
});
