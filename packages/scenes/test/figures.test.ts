import * as THREE from "three";
import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { dressed } from "../src/dress.ts";
import { buildFigure } from "../src/figure.ts";
import { sculptedHair } from "../src/hair.ts";
import { Figure, Film, type FilmInput, planFilm } from "../src/index.ts";
import { clearOfEyes } from "../src/locks.ts";
import { lipsAt, soundedAt } from "../src/mouth.ts";
import { ANIMALS, FEELINGS, HAIR, HATS, HEADS, OUTFITS, type Person } from "../src/schema.ts";

const person = (own: object = {}) => Figure.parse({ kind: "person", ...own }) as Person;
const film = (own: object, says: object[] = [], voices = {}) => {
  const input: FilmInput = {
    title: "Test",
    cast: { ivy: { kind: "person" } },
    places: { yard: {} },
    shots: [{ id: "one", place: "yard", seconds: 2, people: { ivy: own }, says } as never],
  };
  const { plan, problems } = planFilm(Film.parse(input), voices);
  expect(problems).toEqual([]);
  return new Acting(plan.shots[0]!);
};

test("what nobody chose goes with the outfit, and what somebody chose stays", () => {
  expect(dressed(person({ outfit: "police" }))).toMatchObject({ hat: "peaked", legs: "#1b2440" });
  expect(dressed(person({ outfit: "king", hat: "none" })).hat).toBe("none");
  expect(dressed(person({ outfit: "suit", top: "#112233" })).legs).toBe("#112233");
  expect(dressed(person({ outfit: "hoodie", top: "#aa3311" })).hatColour).toBe("#aa3311");
});

test("people whom nobody described any closer differ, and each stays the same", () => {
  const legs = Array.from({ length: 12 }, (_, i) => dressed(person({ name: `P${i}` })).legs);
  expect(new Set(legs).size).toBeGreaterThan(3);
  expect(dressed(person({ name: "P1" }))).toEqual(dressed(person({ name: "P1" })));
});

test("hair before the face ends above the eyes", () => {
  // The upper edge of an eye is 0.466 over the chin, and hair hangs from 0.6.
  for (let a = -0.4; a <= 0.4; a += 0.05)
    for (const lean of [-0.4, 0, 0.4]) expect(0.6 - clearOfEyes(a, lean)).toBeGreaterThan(0.47);
});

test("no haircut comes over the eyes, with a hat or without", () => {
  // The widest eye reaches from the middle to 0.43 radians, and up to 0.466.
  const spot = new THREE.Vector3();
  const all = HAIR.flatMap((hair) =>
    (["none", "cap", "hood"] as const).flatMap((hat) =>
      ["#111111", "#7a2c14"].map((hairColour) => ({ hair, hat, hairColour })),
    ),
  );
  for (const own of all) {
    let lowest = 9;
    const head = new THREE.Group().add(new THREE.Group(), ...sculptedHair(dressed(person(own))));
    head.updateMatrixWorld(true);
    head.traverse((it) => {
      if (!(it instanceof THREE.Mesh)) return;
      const at = it.geometry.getAttribute("position");
      for (let i = 0; i < at.count; i++) {
        spot.fromBufferAttribute(at, i).applyMatrix4(it.matrixWorld);
        if (Math.abs(Math.atan2(spot.x, spot.z)) < 0.43) lowest = Math.min(lowest, spot.y);
      }
    });
    expect(lowest, JSON.stringify(own)).toBeGreaterThan(0.466);
  }
});

test("every hair, hat, and outfit can be built", () => {
  const standing = film({}).pose("ivy", 1);
  const all = [
    ...HAIR.map((hair) => ({ hair })),
    ...HATS.map((hat) => ({ hat, hair: "long" })),
    ...OUTFITS.map((outfit) => ({ outfit, sign: "K" })),
    ...OUTFITS.map((outfit) => ({ outfit, look: "big-head" })),
    ...OUTFITS.map((outfit) => ({ outfit, look: "painted", hair: "side-braid", extras: ["fur"] })),
  ];
  for (const own of all) {
    const { root, show } = buildFigure(person(own));
    show(standing);
    const { min, max } = new THREE.Box3().setFromObject(root);
    expect(min.y, JSON.stringify(own)).toBeGreaterThan(-0.1);
    expect(max.y, JSON.stringify(own)).toBeLessThan(4.4);
  }
});

test("every animal and every head stands on the ground, and has a face and a hand", () => {
  const standing = film({}).pose("ivy", 1);
  const all = [
    ...ANIMALS.map((animal) => ({ kind: "animal", animal })),
    ...HEADS.map((head) => ({ kind: "person", head })),
    ...HEADS.map((head) => ({ kind: "person", head, outfit: "hoodie", hat: "cap", sign: "K" })),
  ];
  for (const own of all) {
    const { root, face, hand, height, show } = buildFigure(Figure.parse(own));
    show(standing);
    const { min, max } = new THREE.Box3().setFromObject(root);
    const who = JSON.stringify(own);
    expect(min.y, who).toBeGreaterThan(-0.12);
    expect(min.y, who).toBeLessThan(0.1);
    expect(max.y, who).toBeLessThan(4.6);
    expect(height, who).toBeGreaterThan(0.5);
    expect(hand?.parent, who).toBeTruthy();
    expect(face.half[0], who).toBeGreaterThan(0.1);
    expect(face.at.y, who).toBeGreaterThan(0.2);
  }
});

test("an animal on two legs wears its fur, unless it is given clothes", () => {
  expect(dressed(person({ head: "fox" })).outfit).toBe("fur");
  expect(dressed(person({ head: "fox", outfit: "police" }))).toMatchObject({ hat: "peaked" });
  expect(dressed(person({})).outfit).toBe("coat");
  expect(dressed(person({ outfit: "fur" })).outfit).toBe("shirt");
  expect(dressed(person({ head: "fox" })).skin).not.toBe(dressed(person({ head: "wolf" })).skin);
});

test("lips meet for an m, are round for an o, and shut when nothing is heard", () => {
  expect(lipsAt("mmmm", 0.5, 1).open).toBeLessThan(0.1);
  expect(lipsAt("oooo", 0.5, 1)).toMatchObject({ round: 0.9 });
  expect(lipsAt("aaaa", 0.5, 1).open).toBeGreaterThan(0.9);
  expect(lipsAt("eeee", 0.5, 1).round).toBeLessThan(0);
  expect(lipsAt("aaaa", 0.5, 0).open).toBe(0);
  expect(lipsAt("आआआआ", 0.5, 1).open).toBeGreaterThan(0.9);
  expect(lipsAt("...", 0.5, 1).open).toBe(0);
});

test("letters wait while the voice is silent", () => {
  const loud = `${"8".repeat(24)}${"0".repeat(24)}${"8".repeat(24)}`;
  expect(soundedAt(loud, 1, 3)).toBeCloseTo(0.5);
  expect(soundedAt(loud, 1.9, 3)).toBeCloseTo(0.5);
  expect(soundedAt(loud, 3, 3)).toBeCloseTo(1);
  expect(soundedAt(undefined, 1, 4)).toBeCloseTo(0.25);
});

test("a mouth opens and shuts again and again while somebody speaks", () => {
  const voice = { v: { seconds: 2, loud: "8".repeat(48) } };
  const acting = film({}, [{ who: "ivy", text: "Mama, my moon boat moved!", voice: "v" }], voice);
  const open = Array.from({ length: 48 }, (_, i) => acting.pose("ivy", i / 24).face.talk);
  const turns = open.filter((n, i) => i && n > 0.35 !== open[i - 1]! > 0.35).length;
  expect(turns).toBeGreaterThan(5);
});

test("each feeling is a face of its own", () => {
  const faces = FEELINGS.map((feeling) => JSON.stringify(film({ feeling }).pose("ivy", 1).face));
  expect(new Set(faces).size).toBe(FEELINGS.length);
});
