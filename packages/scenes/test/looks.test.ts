import * as THREE from "three";
import { expect, test } from "vitest";
import { changesOf } from "../src/faces.ts";
import { buildFigure } from "../src/figure.ts";
import { Figure } from "../src/index.ts";
import { HATS } from "../src/schema.ts";
import { garden } from "./garden.ts";

/** What people look like, from one shot to the next and with every hat. */

const built = (own: object) => {
  const figure = Figure.parse({ kind: "person", look: "big-head", ...own });
  const { root } = buildFigure(figure);
  root.updateMatrixWorld(true);
  let meshes = 0;
  root.traverse((it) => {
    if (it instanceof THREE.Mesh) meshes++;
  });
  return { figure, meshes, high: new THREE.Box3().setFromObject(root).max.y };
};

test("a large head wears every hat", () => {
  const bald = built({ hair: "none", hat: "none" });
  for (const hat of HATS) {
    const one = built({ hair: "none", hat });
    if (hat !== "none") expect(one.meshes, hat).toBeGreaterThan(bald.meshes);
    // And nobody is bald on top because of what they wear.
    expect(built({ hat }).high, hat).toBeGreaterThan(bald.high + 0.05);
  }
});

test("tears are drawn again as they run", () => {
  const { acting } = garden([{ people: { tom: { feeling: "crying" } } }]);
  const [one, two] = [1, 1.1].map((t) => ({ ...acting[0]!.pose("tom", t), eyes: [0, 0] as never }));
  two!.face = one!.face;
  expect(changesOf(one!)).not.toBe(changesOf(two!));
  const calm = { ...one!, face: { ...one!.face, tears: 0 } };
  expect(changesOf(calm)).toBe(changesOf({ ...calm, t: 3 }));
});
