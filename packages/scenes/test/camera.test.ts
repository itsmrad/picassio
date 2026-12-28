import { describe, expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { isInTheWay, kickAt, posed, viewAt } from "../src/camera.ts";
import { checkFilm } from "../src/check.ts";
import { isAlike } from "../src/cuts.ts";
import { bitsOf } from "../src/effects/bits.ts";
import { covers, headsAt, roomFor } from "../src/effects/room.ts";
import { fit, project, propBetween } from "../src/fit.ts";
import { Film, type FilmInput, type PlannedShot, planFilm } from "../src/index.ts";
import type { Way } from "../src/pose.ts";
import { seenOf } from "../src/seen.ts";

type ShotInput = FilmInput["shots"][number];
const TALL = 1080 / 1920;
const film = (...shots: Partial<ShotInput>[]) =>
  planFilm(
    Film.parse({
      title: "Test",
      cast: {
        pia: { kind: "person", size: 0.8 },
        otto: { kind: "person" },
        wren: { kind: "person" },
      },
      places: {
        square: {
          from: "village",
          people: {
            pia: { at: [0, 0.6], facing: 20 },
            otto: { at: [-1.9, -0.2], facing: "pia" },
            wren: { at: [1.9, -0.6], facing: "pia" },
          },
        },
      },
      shots: shots.map((shot, i) => ({ id: `s${i}`, place: "square", seconds: 2, ...shot })),
    }),
  );
const one = (shot: Partial<ShotInput>) => film(shot).plan.shots[0]!;
const times = (shot: PlannedShot, count = 9) =>
  Array.from({ length: count }, (_, i) => (i / (count - 1)) * shot.seconds);

test("the usual view is low and near, and shows the one it is about and others", () => {
  const shot = one({ camera: { on: "pia" } });
  const acting = new Acting(shot);
  for (const t of times(shot)) {
    const view = viewAt(acting, t, "9:16");
    expect(view.eye[1]).toBeLessThan(2.6);
    const [head, foot] = [3 * 0.8, 0].map((y) => project(view, TALL, [0, y, 0.6]).y);
    expect(foot! - head!).toBeGreaterThan(0.4);
    const heads = headsAt(acting, t, "9:16");
    expect(heads.length).toBeGreaterThan(1);
    const { x, y } = heads.find(({ id }) => id === "pia")!;
    expect(Math.abs(x - 0.5)).toBeLessThan(0.3);
    expect(y).toBeLessThan(0.5);
  }
});

test("everything that has to be in the picture is in it", () => {
  const points: Way[] = [
    [-3, 0, 0],
    [2, 3, -4],
    [0, 1, 3],
  ];
  const [angle, pitch, fov] = [0.4, 0.3, 1.1];
  const wish = { point: [0, 1, 0] as Way, high: 0.3, far: 2 };
  const { eye } = fit(points, [angle, pitch, fov, TALL], { side: 0.8, top: 0.7, foot: 0.9 }, wish);
  const look = [
    eye[0] - Math.sin(angle) * Math.cos(pitch),
    eye[1] - Math.sin(pitch),
    eye[2] - Math.cos(angle) * Math.cos(pitch),
  ] as Way;
  for (const point of points) {
    const { x, y } = project({ eye, look, fov: (fov * 180) / Math.PI, lean: 0 }, TALL, point);
    expect(Math.abs(x - 0.5)).toBeLessThan(0.4001);
    expect(y).toBeGreaterThan(0.1499);
    expect(y).toBeLessThan(0.9501);
  }
});

test("whoever speaks is seen from the front, also when a model asks for their back", () => {
  const says = [{ who: "pia", text: "Give it back." }];
  const shot = one({ camera: { on: "pia", angle: 170, size: "full" }, says });
  expect(seenOf(shot, "9:16")).toMatchObject({ who: "pia", isSeen: true });
  // Who does nothing may turn their back on us.
  const back = one({ camera: { on: "pia", angle: 170, size: "full" }, only: ["pia"] });
  expect(seenOf(back, "9:16").turned).toBeGreaterThan(100);
});

test("somebody seen from the side opens towards the lens, but not with their hands on a thing", () => {
  const at = { people: { pia: { facing: 90 } }, only: ["pia"] };
  const camera = { from: [0, 2, 8] as Way, look: [0, 2, 0] as Way };
  const turn = (does: ShotInput["does"]) => {
    const acting = new Acting(one({ ...at, camera, does }));
    const eye = viewAt(acting, 1, "9:16").eye;
    return posed(acting, "pia", 1, eye).yaw - acting.pose("pia", 1, eye).yaw;
  };
  expect(turn([])).toBeLessThan(-0.2);
  expect(Math.abs(turn([{ who: "pia", do: "reach", to: "well", at: 0.5 }]))).toBeLessThan(0.1);
});

test("a glide goes through nobody and nothing", () => {
  for (const on of [["otto", "wren"], ["wren", "well", "otto"], ["pia"]]) {
    const shot = one({ camera: { on, move: "glide", size: "medium" }, seconds: 3 });
    const acting = new Acting(shot);
    for (const t of times(shot, 40))
      expect(isInTheWay(acting, viewAt(acting, t, "9:16").eye, t), `${on} at ${t}`).toBe(false);
  }
});

test("over a shoulder, the listener is near and the speaker is free", () => {
  const says = [{ who: "otto", text: "Nobody sits here." }];
  const shot = one({ camera: { on: "otto", over: "pia" }, says });
  const seen = seenOf(shot, "9:16");
  expect(seen).toMatchObject({ who: "otto", isSeen: true, before: [] });
  const acting = new Acting(shot);
  const { eye } = viewAt(acting, 1, "9:16");
  const far = (id: string) => Math.hypot(...acting.face(id, 1).map((v, i) => v - eye[i]!));
  expect(far("pia")).toBeLessThan(far("otto") * 0.75);
});

describe("a talk is seen from one side", () => {
  const SPOTS = [
    [-0.9, 1, 0.9, 1],
    [-1.4, 1.8, 1.2, -0.4],
    [0.2, 2.4, 0, -0.6],
    [1.2, 0.4, -1.2, 1.4],
  ] as const;
  type View = NonNullable<ShotInput["camera"]>;
  const talk = (shape: Film["shape"], from: string, spots: readonly number[], shots: View[]) =>
    planFilm(
      Film.parse({
        ...{ title: "Test", shape, cast: { ann: { kind: "person" }, bob: { kind: "person" } } },
        places: {
          here: {
            from,
            people: {
              ann: { at: spots.slice(0, 2), facing: "bob" },
              bob: { at: spots.slice(2), facing: "ann" },
            },
          },
        },
        shots: shots.map((camera, i) => ({
          ...{ id: `s${i}`, place: "here", seconds: 2, camera },
          // Whoever talks to one who is left out, and looks at us, may be seen from any side.
          ...(typeof camera.on === "string" &&
            !camera.over &&
            Math.abs(spots[0]! - spots[2]!) > 1 && { only: [camera.on] }),
          ...(typeof camera.on === "string" && {
            says: [{ who: camera.on, text: "Give it back." }],
          }),
        })),
      }),
    ).plan.shots;
  /** On which side of the picture ann is, or would be: -1 is the left. */
  const sideOfAnn = (
    shot: PlannedShot,
    shape: Film["shape"],
    [ax, az, bx, bz]: readonly number[],
  ) => {
    const acting = new Acting(shot);
    return times(shot, 5).map((t) => {
      const { eye, look } = viewAt(acting, t, shape);
      const right = [eye[2] - look[2], look[0] - eye[0]] as const;
      return Math.sign((ax! - bx!) * right[0] + (az! - bz!) * right[1]);
    });
  };
  test.each(["9:16", "16:9", "1:1"] as const)("%s", (shape) => {
    for (const from of ["square", "street", "kitchen", "village", "bakery"])
      for (const spots of SPOTS) {
        const shots = talk(shape, from, spots, [
          { on: ["ann", "bob"], size: "full" },
          { on: "ann", over: "bob", size: "medium" },
          { on: "bob", over: "ann", size: "medium" },
          { on: "ann", size: "close" },
          { on: "bob", size: "medium", angle: -30 },
          { on: "ann", size: "full", angle: 40 },
          { on: "bob", size: "close", angle: 40 },
        ]);
        const sides = shots.flatMap((shot) => sideOfAnn(shot, shape, spots));
        expect(new Set(sides).size, `${from} ${spots}: ${sides}`).toBe(1);
      }
  });

  test("and the lens does not jump to the other side when the listener walks", () => {
    const { plan } = planFilm(
      Film.parse({
        ...{ title: "Test", cast: { ann: { kind: "person" }, bob: { kind: "person" } } },
        places: {
          here: {
            from: "bedroom",
            people: { ann: { at: [-1, 1], facing: "bob" }, bob: { at: [1, 1], facing: "ann" } },
          },
        },
        shots: [
          {
            ...{ id: "a", place: "here", seconds: 3, camera: { on: "ann", over: "bob" } },
            does: [{ who: "bob", do: "walk", to: [2.5, 2.5], at: 0 }],
          },
        ],
      }),
    );
    const acting = new Acting(plan.shots[0]!);
    const eyes = Array.from({ length: 72 }, (_, i) => viewAt(acting, i / 24, "9:16").eye);
    const steps = eyes.slice(1).map((eye, i) => Math.hypot(...eye.map((v, n) => v - eyes[i]![n]!)));
    expect(Math.max(...steps)).toBeLessThan(0.4);
  });
});

test("a glimpse cuts to a thing and back", () => {
  const shot = one({ camera: { on: "pia", glimpse: { on: "well", at: 0.8, for: 0.5 } } });
  const acting = new Acting(shot);
  const on = (t: number) => viewAt(acting, t, "9:16").on;
  expect([0.7, 0.9, 1.35].map(on)).toEqual(["pia", "well", "pia"]);
});

test("a hit throws the picture for a few frames, and it always creeps a little", () => {
  const { hits, does } = one({ sounds: [{ sound: "hit-deep", at: 1, hit: true }] });
  expect(kickAt({ hits, does }, 0.95)).toEqual({ zoom: 1, x: 0, y: 0, roll: 0 });
  expect(kickAt({ hits, does }, 1).zoom).toBeLessThan(0.9);
  expect(kickAt({ hits, does }, 1.3).zoom).toBeGreaterThan(0.99);

  const acting = new Acting(one({ camera: { on: "pia", shake: 0 } }));
  const [a, b] = [0, 2].map((t) => viewAt(acting, t, "9:16").eye) as [Way, Way];
  expect(Math.hypot(...a.map((v, i) => v - b[i]!))).toBeGreaterThan(0.1);
});

test("two shots after each other in one place never have the same size and angle", () => {
  const camera = { on: "pia", size: "close" } as const;
  const { shots } = film({ camera }, { camera }, { camera }, { camera }).plan;
  for (let i = 1; i < shots.length; i++) {
    const [last, next] = [shots[i - 1]!, shots[i]!];
    const end = viewAt(new Acting(last), last.seconds, "9:16");
    expect(isAlike(end, viewAt(new Acting(next), 0, "9:16")), next.id).toBe(false);
    expect(seenOf(next, "9:16").isSeen, next.id).toBe(true);
  }
});

test("a thing is in the way only where it really is", () => {
  const table = { prop: "table", at: [0, 0, 0] as Way, turn: 0, size: 1 };
  expect(propBetween(table, [0, 1.05, 5], [0, 1.05, -5])).toBe(true);
  // Between its legs one sees through.
  expect(propBetween(table, [0, 0.4, 5], [0, 0.4, -5])).toBe(false);
});

test("a word belongs to a head and hides no face, and comes when it is spoken", () => {
  const { plan, problems } = film({
    camera: { on: ["pia", "otto"], size: "medium" },
    says: [{ who: "pia", text: "I sat down." }],
    effects: [
      { show: "word", text: "+1", to: "pia", on: "down" },
      { show: "word", text: "???", to: "otto", at: 0.2 },
      { show: "sign", text: "DAYS WITHOUT A CHAIR: 412" },
    ],
  });
  expect(problems).toEqual([]);
  const shot = plan.shots[0]!;
  const acting = new Acting(shot);
  expect(shot.effects![0]!.at).toBeGreaterThan(0.4);
  for (const effect of shot.effects!) {
    const box = roomFor(effect, acting, "9:16");
    for (const k of [0.05, 0.5, 0.95])
      for (const head of headsAt(acting, effect.at + k * effect.for, "9:16"))
        expect(covers(box, head), `${effect.text} on ${head.id}`).toBeLessThan(0.15);
  }
});

test("says what an effect lacks", () => {
  const { problems } = film({
    effects: [
      { show: "sign" },
      { show: "word", text: "!", on: "chair" },
      { show: "zzz", to: "bob" },
    ],
  });
  expect(problems.join("\n")).toMatch(/sign needs "text".*\n.*"chair".*\n.*"bob": it is not there/);
});

test("knows who is seen, what is hidden, and dust that nobody makes", () => {
  const wall = {
    ...{ prop: "built", id: "box", at: [0, 0, 3] as Way },
    parts: [{ size: [3, 4, 0.3] as Way, at: [0, 2, 0] as Way, colour: "#888888" }],
  };
  const { plan } = planFilm(
    Film.parse({
      title: "Test",
      cast: { pia: { kind: "person" } },
      places: { yard: { props: [wall], people: { pia: { at: [0, 0] } } } },
      shots: [
        {
          ...{ id: "a", place: "yard", seconds: 2 },
          camera: { on: "pia", from: [0, 2, 8], look: [0, 2, 0] },
          effects: [{ show: "earth" }],
        },
      ],
    }),
  );
  const seen = seenOf(plan.shots[0]!, "9:16");
  expect(seen).toMatchObject({ isSeen: false, before: ["the box"] });
  expect(seen.wrong.join(" ")).toContain("nobody does anything that makes it");
});

test("bits are the same every time, and land", () => {
  const earth = { show: "earth", for: 1 } as const;
  expect(bitsOf(earth, 0.4, "a")).toEqual(bitsOf(earth, 0.4, "a"));
  const inAir = (l: number) => bitsOf(earth, l, "a").filter(({ at }) => at[1] > 0).length;
  expect(inAir(0.3)).toBeGreaterThan(3);
  expect(inAir(3)).toBe(0);
});

test("a neighbour who is cut off leaves a picture of one person, but not one who hugs them", () => {
  const of = (does: ShotInput["does"]) => {
    const shot = one({ camera: { on: "pia", size: "close" }, does });
    return viewAt(new Acting(shot), 1, "9:16").gone;
  };
  expect(of([{ who: "wren", do: "point", to: "pia" }])).toContain("wren");
  expect(of([{ who: "wren", do: "hug", to: "pia" }])).not.toContain("wren");
});

test("of two who are at work together one face is seen", () => {
  for (const deed of ["hug", "hit", "give"] as const)
    for (const facing of [180, 150, -150]) {
      const { plan } = planFilm(
        Film.parse({
          title: "Test",
          cast: { otto: { kind: "person" }, wren: { kind: "person" } },
          places: {
            yard: {
              people: {
                otto: { at: [0, 0], facing, holds: "cup" },
                wren: { at: [0.3, -1.6], facing: 180 },
              },
            },
          },
          shots: [
            { id: "a", place: "yard", seconds: 2, does: [{ who: "otto", do: deed, to: "wren" }] },
          ],
        }),
      );
      const acting = new Acting(plan.shots[0]!);
      expect(headsAt(acting, 1.2, "9:16").length, `${deed} ${facing}`).toBeGreaterThan(0);
    }
});

test("whoever works at a table or with somebody may stand close", () => {
  const { plan } = planFilm(
    Film.parse({
      title: "Test",
      cast: { otto: { kind: "person" }, wren: { kind: "person" } },
      places: {
        yard: {
          props: [{ prop: "table", id: "table", at: [0, 0, 0] }],
          people: {
            otto: { at: [0, 1.1], facing: 180, holds: "cup" },
            wren: { at: [0.9, 1.3], facing: "otto" },
          },
        },
      },
      shots: (["give", "hug"] as const)
        .map((deed) => ({ who: "otto", do: deed, to: "wren" }))
        .concat(
          (["pour", "write"] as const).map((deed) => ({
            who: "otto",
            do: deed as never,
            to: "table",
          })),
        )
        .map((deed, i) => ({
          id: `s${i}`,
          place: "yard",
          seconds: 2,
          does: [deed],
          only: i > 1 ? ["otto"] : undefined,
        })),
    }),
  );
  expect(checkFilm(plan).faults.join("\n")).not.toContain("stand");
});
