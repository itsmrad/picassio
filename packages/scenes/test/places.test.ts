import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { viewAt } from "../src/camera.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { buildSet, forget } from "../src/set.ts";
import { clearWay } from "../src/stage.ts";
import { WORLDS } from "../src/worlds/all.ts";

/** What a viewer sees of the ready places while people act in them. */

const SHAPES = ["9:16", "16:9", "1:1"] as const;
const SPOTS = [
  [-2.6, 0.6, 2.6, 0.6],
  [-3, -1.2, -1.2, -1.4],
  [1.4, -1.4, 3.2, -0.8],
  [2.8, 0.2, 2.6, 2.4],
];
type View = NonNullable<FilmInput["shots"][number]["camera"]>;
const VIEWS: View[] = [
  {},
  { size: "wide", on: ["ann", "bob"] },
  { on: "bob", size: "medium", angle: -30 },
  { on: "ann", size: "full", angle: 50 },
  { on: ["ann", "bob"], size: "medium", move: "glide" },
];
function* shotsIn(from: string) {
  for (const spots of SPOTS)
    for (const shape of SHAPES)
      for (const camera of VIEWS) {
        const { plan } = planFilm(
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
            shots: [{ id: "a", place: "here", seconds: 2, camera }],
          }),
        );
        const acting = new Acting(plan.shots[0]!);
        yield { acting, shape, name: `${from} ${spots} ${shape} ${JSON.stringify(camera)}` };
      }
}

type Wall = ReturnType<typeof buildSet>["walls"][number];
/** Whether a point is no further from a wall than the deepest thing on it. Others need no look. */
const isNear = ({ solid, at, out }: Wall, point: THREE.Vector3) =>
  Math.max(0.5, ...(solid?.parts ?? []).map((p) => p.at[2] + Math.max(...p.size) / 2)) >
  -point.clone().sub(at).dot(out);

describe.each(Object.keys(WORLDS))("%s", (from) => {
  test("nothing on a wall is before a face", () => {
    const ray = new THREE.Raycaster();
    const hidden: string[] = [];
    let set: ReturnType<typeof buildSet> | undefined;
    for (const { acting, shape, name } of shotsIn(from)) {
      const { shot } = acting;
      if (!set) {
        set = buildSet({ ...shot.place, crowd: 0 }, shot.placeId);
        set.root.updateMatrixWorld(true);
      }
      clearWay(acting, set, shape);
      for (const t of [0, 1, 2]) {
        const { eye, gone, on } = viewAt(acting, t, shape);
        const from = new THREE.Vector3(...eye);
        const walls = set.walls.filter(
          ({ out, at, isGone }) => !isGone && from.clone().sub(at).dot(out) < -0.05,
        );
        for (const id of Object.keys(shot.cast)) {
          if (gone.includes(id) || (typeof on === "string" && on !== id)) continue;
          const face = new THREE.Vector3(...acting.face(id, t));
          ray.set(from, face.clone().sub(from).normalize());
          // From where the lens begins to see to just before the face.
          [ray.near, ray.far] = [0.12, from.distanceTo(face) - 0.7];
          const near = walls.filter((wall) => [from, face].some((at) => isNear(wall, at)));
          if (ray.intersectObjects(near.map((it) => it.mesh)).length)
            hidden.push(`${name} at ${t}`);
        }
      }
    }
    expect(hidden).toEqual([]);
  });
});

describe("memory is given back", () => {
  const placeOf = (from: string) => ({
    ...planFilm(
      Film.parse({
        ...{ title: "Test", cast: { ann: { kind: "person" } } },
        places: { here: { from, props: [{ prop: "table", at: [0, 0, 0] }] } },
        shots: [{ id: "a", place: "here", seconds: 1 }],
      }),
    ).plan.shots[0]!.place,
    crowd: 1,
  });
  /** How many shapes there are below these, and how many of them have been given back so far. */
  const watched = (roots: THREE.Object3D[]) => {
    const shapes = new Set<THREE.BufferGeometry>();
    let gone = 0;
    for (const root of roots)
      root.traverse((it) => {
        if (!(it instanceof THREE.Mesh) || shapes.has(it.geometry)) return;
        shapes.add(it.geometry);
        it.geometry.addEventListener("dispose", () => gone++);
      });
    return () => ({ all: shapes.size, gone });
  };

  test("of a place, once the film has gone on to others", () => {
    const { root } = buildSet(placeOf("bakery"), "first");
    const place = watched(root.children.filter((it) => it.userData.isKept));
    for (const name of ["a", "b"]) buildSet(placeOf("kitchen"), name);
    expect(place()).toMatchObject({ gone: 0 });
    for (const name of ["c", "d"]) buildSet(placeOf("kitchen"), name);
    expect(place().all).toBeGreaterThan(20);
    expect(place().gone).toBeGreaterThanOrEqual(place().all);
  });

  test("of a shot, but its place stays for the next one", () => {
    const { root } = buildSet(placeOf("office"), "here");
    const isKept = (it: THREE.Object3D) => !!it.userData.isKept;
    const place = watched(root.children.filter(isKept));
    const own = watched(root.children.filter((it) => !isKept(it)));
    forget(root);
    expect(own().all).toBeGreaterThan(3);
    expect(own().gone).toBeGreaterThanOrEqual(own().all);
    expect(place()).toMatchObject({ gone: 0 });
  });
});
