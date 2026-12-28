import * as THREE from "three";
import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { viewAt } from "../src/camera.ts";
import { checkFilm, clearOfFaces } from "../src/check.ts";
import { buildFigure } from "../src/figure.ts";
import { Figure, Film, type FilmInput, Place, planFilm, Score, Shot } from "../src/index.ts";
import { kitText } from "../src/kit.ts";
import { judgeLight } from "../src/light.ts";
import { MOMENTS } from "../src/moments.ts";
import { chordOf, noteOf, playScore, RATE, type Sound } from "../src/score.ts";

const SHOP: FilmInput = {
  title: "Test",
  cast: { tom: { kind: "person" }, ivy: { kind: "person", hair: "curls" } },
  places: {
    bakery: {
      from: "shop",
      people: {
        tom: { at: [-1.4, 1.2], facing: "ivy" },
        ivy: { at: [1.4, 1.2], facing: "tom" },
      },
    },
  },
  shots: [
    {
      ...{ id: "one", place: "bakery", seconds: 2, camera: { on: "ivy", size: "close" } },
      says: [{ who: "ivy", text: "Not the cake." }],
    },
    {
      ...{ id: "two", place: "bakery", seconds: 2, camera: { size: "full" } },
      sounds: [{ sound: "tap", at: 1, hit: true }],
    },
  ],
};
const plan = (change: Partial<FilmInput> = {}, voices = {}) =>
  planFilm(Film.parse({ ...SHOP, ...change }), voices);
const shot = (change: object) => ({ ...SHOP.shots[0]!, ...change });

test("a moment sets the camera, and what the shot says itself wins", () => {
  const cameraOf = (change: object) => Shot.parse({ id: "a", place: "bakery", ...change }).camera;
  expect(cameraOf({ moment: "discovery" })).toMatchObject(MOMENTS.discovery.camera);
  expect(cameraOf({ moment: "joke", camera: { on: "ivy", size: "medium" } })).toMatchObject({
    ...MOMENTS.joke.camera,
    ...{ on: "ivy", size: "medium" },
  });
  expect(cameraOf({})).toMatchObject({ size: "place", angle: 20, move: "still" });
  expect(Shot.safeParse({ id: "a", place: "bakery", moment: "nap" }).success).toBe(false);
  for (const broken of [null, 5, { moment: "joke", camera: 5 }])
    expect(Shot.safeParse(broken).success).toBe(false);
  for (const name of Object.keys(MOMENTS)) expect(kitText()).toContain(`\n${name}: `);
  // Each of them can be filmed as it is.
  const shots = Object.keys(MOMENTS).map((moment) => ({
    ...{ id: moment, place: "bakery", seconds: 2, moment, camera: { on: "ivy" } },
  })) as FilmInput["shots"];
  expect(plan({ shots }).problems).toEqual([]);
});

test("tells everything that does not fit at once, with what there is instead", () => {
  const { problems } = plan({
    shots: [
      shot({ place: "moon" }),
      shot({ id: "b", says: [{ who: "bob", text: "Hello." }] }),
      shot({ id: "c", does: [{ who: "ivy", do: "walk" }] }),
      shot({ id: "d", camera: { on: "lamp-9" } }),
    ],
    score: { parts: [{ shot: "z", chords: "Dm H7", tune: "D5 X" }] },
  });
  const text = problems.join("\n");
  for (const part of [
    'no place "moon". There are: bakery',
    '"bob" speaks but is not in the cast',
    'ivy needs "to" for walk',
    'the camera is on "lamp-9" is not there',
    'no shot "z"',
    "H7, X cannot be played",
  ])
    expect(text).toContain(part);
});

test("a mouth goes on moving after a cut, for as long as the voice speaks", () => {
  const { plan: film } = plan(
    {
      shots: [shot({ says: [{ who: "ivy", text: "Not the cake.", voice: "v" }] }), SHOP.shots[1]!],
    },
    { v: { seconds: 3, loud: "555" } },
  );
  expect(film.shots[1]!.says).toMatchObject([{ who: "ivy", at: -2, seconds: 3, loud: "555" }]);
});

test("finds somebody in a wall, and a film where nothing sounds", () => {
  const far = shot({ id: "wall", people: { ivy: { at: [9, 0] } } });
  const all = checkFilm(plan({ shots: [SHOP.shots[0]!, far] }).plan);
  const found = [...all.faults, ...all.flaws].join("\n");
  expect(found).toContain("shot wall: ivy stands in a wall");
  expect(found).toContain("There is no music");
});

test("whoever lies is in the bed, and the camera looks down at the face", () => {
  const { plan: film } = plan({
    places: { room: { from: "bedroom" } },
    shots: [
      shot({ place: "room", only: ["ivy"], people: { ivy: { pose: "lie" } } }),
      shot({
        ...{ id: "low", place: "room", only: ["ivy"], people: { ivy: { pose: "lie" } } },
        camera: { on: "ivy", from: [-2.2, 0.4, 5], look: [-2.2, 1, -2] },
      }),
    ],
  });
  const acting = new Acting(film.shots[0]!);
  const bed = film.shots[0]!.place.props.find((p) => p.prop === "bed")!;
  const [x, y, z] = acting.face("ivy", 1);
  expect(Math.hypot(x - bed.at[0], z - (bed.at[2] - 1.3))).toBeLessThan(0.1);
  expect(viewAt(acting, 1, "9:16").eye[1]).toBeGreaterThan(y + 0.8);
  const found = checkFilm(film).faults.join("\n");
  expect(found).not.toContain("shot one: ivy lies");
  expect(found).toContain("cannot be seen: ivy lies and looks up");
});

test("refuses what nobody does on purpose, and says what to do", () => {
  const faults = (...shots: object[]) =>
    checkFilm(plan({ shots: shots as FilmInput["shots"] }).plan).faults.join("\n");
  const people = (ivy: object, tom = {}) => ({ people: { ivy, tom } });
  const on = (camera: object) => ({ camera: { on: "ivy", size: "close", ...camera } });
  expect(faults(...SHOP.shots)).toBe("");
  expect(faults(shot({ ...people({ at: [0, 4], up: 1.5 }), only: ["ivy"] }))).toContain(
    "ivy hangs in the air at 1.5",
  );
  expect(faults(shot(people({ at: [0, 1] }, { at: [0.2, 1] })))).toContain("stand in each other");
  // The camera looks at one who hears it, or at nobody who has to do with it.
  const tells = { says: [{ who: "tom", text: "Not the cake." }] };
  expect(faults(shot({ ...tells, ...on({}) }))).toBe("");
  expect(faults(shot({ ...tells, only: ["tom"], camera: { on: [0, 9, 0] } }))).toContain(
    "tom speaks and cannot be seen: tom is outside the picture",
  );
  expect(faults(shot(on({ from: [0, 2, 60], look: [0, 2, 0] })))).toContain("too small to see");
  const wall = {
    prop: "built",
    id: "box",
    at: [1.4, 0, 3],
    parts: [{ shape: "box", size: [3, 4, 0.3], at: [0, 2, 0], colour: "#888888" }],
  };
  const { film } = {
    film: plan({
      places: { bakery: { ...SHOP.places!.bakery, props: [wall] } } as never,
      shots: [shot(on({ from: [1.4, 2, 6], look: [1.4, 2, 0] }))] as never,
    }),
  };
  expect(checkFilm(film.plan).faults.join("\n")).toContain("the box hides the face of ivy");
});

test("refuses a picture that stands still, and an end without a face to read", () => {
  const faults = (...shots: object[]) =>
    checkFilm(plan({ shots: shots as FilmInput["shots"] }).plan).faults.join("\n");
  const door = {
    ...{ id: "door", place: "bakery", seconds: 3, camera: { on: "door", size: "medium" } },
    only: ["ivy"],
  };
  const rattles = { who: "door", do: "try-handle", at: 1 };
  const [first] = SHOP.shots;
  expect(faults(first!, { ...door, does: [rattles] }, first!)).toContain(
    "shot door: nobody is in the picture for 3.0s, and little moves",
  );
  expect(faults(first!, { ...door, seconds: 1.5, does: [rattles] }, first!)).toBe("");
  const opens = [rattles, { who: "door", do: "open", at: 1.8 }];
  expect(faults(first!, { ...door, does: opens }, first!)).toBe("");

  const still = shot({ id: "still", says: [], seconds: 3 });
  expect(faults(first!, still, first!)).toContain("shot still: nothing moves from 0.0s on");
  const reacts = { ...still, does: [{ who: "ivy", do: "feel", feeling: "scared", at: 1 }] };
  expect(faults(first!, reacts, first!)).toBe("");

  const far = shot({
    id: "far",
    camera: { on: [0, 2, -9], size: "wide" },
    does: [{ who: "ivy", do: "wave" }],
  });
  expect(faults(first!, far)).toContain("shot far: it is the last picture, and no face in it");
});

test("a large word goes where it hides no face", () => {
  const { plan: film } = plan();
  const [face, floor] = [0.4, 0.9].map((y) => ({ x: 0.5, y, wide: 0.6, high: 0.08 }));
  expect(clearOfFaces(film, [0.1, 1], [face!, floor!])).toBe(floor);
  expect(clearOfFaces(film, [0.1, 1], [floor!, face!])).toBe(floor);
});

test("knows a picture that is nearly black from a dark one with somebody in it", () => {
  const drawn = (lit: number) =>
    Uint8ClampedArray.from({ length: 400 * 4 }, (_, i) => (i / 4 < lit * 400 ? 120 : 12));
  expect(judgeLight(drawn(0.05), 20, 20, [], true).dark).toHaveLength(1);
  expect(judgeLight(drawn(0.3), 20, 20, [], true).dark).toHaveLength(0);
});

const played = (music: ReturnType<typeof playScore>) => {
  for (;;) {
    const { done, value } = music.next();
    if (done) return value as Sound | undefined;
  }
};
const loudness = ([left]: Sound, from: number, to: number) =>
  Math.sqrt(
    left.slice(from * RATE, to * RATE).reduce((a, v) => a + v * v, 0) / ((to - from) * RATE),
  );

test("the music is the same each time, is quiet before a big moment, and ends in silence", () => {
  const score = {
    tempo: 96,
    parts: [
      { shot: "one", chords: "Dm Bb", tune: "D5 F5 A5 -", play: ["box", "pluck", "strings"] },
    ],
  };
  const { plan: film } = plan({ score } as Partial<FilmInput>);
  const [one, two] = [played(playScore(film))!, played(playScore(film))!];
  expect(one[0]).toEqual(two[0]);
  expect(one[0].every(Number.isFinite)).toBe(true);
  // The big moment is at 3 seconds.
  expect(loudness(one, 2.85, 3)).toBeLessThan(loudness(one, 1, 2) * 0.02);
  expect(Math.abs(one[0].at(-1)!)).toBeLessThan(0.001);
});

test("reads chords and notes", () => {
  expect(chordOf("Bbm7")).toEqual({ root: 10, steps: [0, 3, 7, 10] });
  expect(chordOf("H")).toBeUndefined();
  expect(noteOf("A4")).toBe(69);
  expect(noteOf("Eb5")).toBe(75);
});

test("a model can send every example that it is shown", () => {
  const schemas = [Figure, Figure, Figure, Place, Shot, Score];
  const examples = kitText().match(/^\{".*?\}(?= |$)/gm)!;
  expect(examples).toHaveLength(schemas.length);
  for (const [i, example] of examples.entries())
    expect(schemas[i]!.safeParse(JSON.parse(example)).error?.message, example).toBeUndefined();
});

test("somebody can look at a person whom the shot leaves out", () => {
  const people = { ivy: { facing: "tom" } };
  const does = [{ who: "ivy", do: "point" as const, to: "tom" }];
  const { plan: film, problems } = plan({
    cast: { ivy: { kind: "person" }, tom: { kind: "person" } },
    places: { here: { from: "hut", people: { ivy: { at: [0, 1] }, tom: { at: [2, 1] } } } },
    shots: [{ id: "a", place: "here", seconds: 2, only: ["ivy"], people, does }],
  });
  expect(problems).toEqual([]);
  expect(film.shots[0]!.people.ivy!.facing).toBe(90);
  expect(film.shots[0]!.does[0]!.to).toEqual([2, 2.3, 1]);
});

test("somebody can face, walk to, or look at the thing that they hold", () => {
  const take = { who: "ivy", do: "pick-up" as const, thing: "key" };
  const changes: Partial<FilmInput["shots"][number]>[] = [
    { people: { ivy: { facing: "key" } }, does: [take] },
    { does: [take, { who: "ivy", do: "walk", to: "key", at: 1.5 }] },
    { does: [take, { who: "ivy", do: "turn", to: "key", at: 1.5 }] },
    { people: { tom: { facing: "key" } }, does: [take] },
  ];
  for (const change of changes) {
    const { plan: film, problems } = plan({
      cast: { ivy: { kind: "person" }, tom: { kind: "person" } },
      places: {
        here: {
          from: "hut",
          props: [{ prop: "key", id: "key", at: [1, 0, 0] }],
          people: { ivy: { at: [0, 1], facing: "tom" }, tom: { at: [2, 1] } },
        },
      },
      shots: [{ id: "a", place: "here", seconds: 3, ...change }],
    });
    expect(problems).toEqual([]);
    expect(() => checkFilm(film), JSON.stringify(change)).not.toThrow();
  }
});

test("an arm before a face is a fault, unless they cover it on purpose", () => {
  const faultsOf = (deed: "point" | "cover-face") =>
    checkFilm(
      plan({
        cast: { ivy: { kind: "person" }, tom: { kind: "person" } },
        places: {
          here: { ground: "grass", people: { ivy: { at: [0, 0] }, tom: { at: [1.4, 1.1] } } },
        },
        shots: [
          {
            ...{ id: "a", place: "here", seconds: 2 },
            does: [
              deed === "point"
                ? { who: "tom", do: deed, to: [-3, 4.6, 1.1], for: 2 }
                : { who: "ivy", do: deed, for: 2 },
            ],
            camera: { on: "ivy", from: [0, 2.4, 6], look: [0, 2.2, 0] },
          },
        ],
      }).plan,
    ).faults.join();
  expect(faultsOf("point")).toContain("the arm of tom hides the face of ivy");
  expect(faultsOf("cover-face")).not.toContain("arm");
});

test.each([
  ["stands", [], {}],
  ["jumps", [{ do: "jump", for: 1 }], {}],
  ["crouches", [{ do: "crouch", for: 0.5 }], {}],
  ["grows", [{ do: "grow", times: 1.7, for: 0.5 }], {}],
  ["shrinks", [{ do: "grow", times: 0.4, for: 0.5 }], {}],
  ["sits", [], { pose: "sit" }],
  ["cowers", [], { feeling: "scared", pose: "crouch" }],
] as const)("the face is known to be where it is drawn, when somebody %s", (_, does, own) => {
  const { plan: film } = plan({
    cast: { ivy: { kind: "person", size: 1.2 } },
    places: { here: { ground: "grass", people: { ivy: { at: [1, 1], facing: 30, ...own } } } },
    shots: [{ id: "a", place: "here", seconds: 2, does: does.map((d) => ({ who: "ivy", ...d })) }],
  });
  const [only] = film.shots;
  const acting = new Acting(only!);
  const { root, face, head, show } = buildFigure(only!.cast.ivy!);
  for (const t of [0.1, 0.4, 0.8, 1.5]) {
    show(acting.pose("ivy", t));
    root.updateMatrixWorld(true);
    // The middle of the head, a little under the eyes.
    const drawn = head!.localToWorld(face.at.clone().setZ(0));
    const known = acting.faceNow("ivy", t);
    expect(drawn.distanceTo(new THREE.Vector3(...known.at)), `at ${t}`).toBeLessThan(0.3);
  }
});
