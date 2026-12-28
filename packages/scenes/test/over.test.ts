import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { viewAt } from "../src/camera.ts";
import { checkFilm } from "../src/check.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { mendCamera } from "../src/mend.ts";

const pair = (apart: number, cast: FilmInput["cast"], camera: object) =>
  planFilm(
    Film.parse({
      title: "Two",
      cast,
      places: { yard: { from: "village" } },
      shots: ["a", "b", "c"].map((id) => ({
        ...{ id, place: "yard", seconds: 2, camera },
        people: {
          ann: { at: [-apart / 2, 0.6], facing: "bo" },
          bo: { at: [apart / 2, 0.6], facing: "ann" },
        },
        says: [{ who: "bo", text: "Nobody sits here." }],
      })),
    }),
  );
const PAIRS: FilmInput["cast"][] = [
  { ann: { kind: "person" }, bo: { kind: "person" } },
  { ann: { kind: "person", size: 0.7 }, bo: { kind: "person" } },
  { ann: { kind: "person" }, bo: { kind: "person", size: 0.7 } },
];

test("whoever speaks is seen over the shoulder of a listener who stands as near as the way asks", () => {
  for (const [i, cast] of PAIRS.entries())
    for (const apart of [1.6, 2, 2.4])
      for (const size of ["close", "medium", "full"]) {
        const { plan } = pair(apart, cast, { on: "bo", over: "ann", size });
        const { faults, flaws } = checkFilm(plan);
        const about = [...faults, ...flaws].filter((text) =>
          /hides|behind|outside|cut off/.test(text),
        );
        expect(about, `pair ${i}, ${apart} apart, ${size}`).toEqual([]);
        const acting = new Acting(plan.shots[0]!);
        const { eye } = viewAt(acting, 1, "9:16");
        const far = (id: string) => Math.hypot(...acting.face(id, 1).map((v, k) => v - eye[k]!));
        expect(far("ann")).toBeLessThan(far("bo") * 0.8);
      }
});

test("two who face each other are seen from the side, also a little from behind one of them", () => {
  const told = (angle: number) =>
    checkFilm(pair(1.6, PAIRS[0]!, { on: ["ann", "bo"], angle, size: "full" }).plan);
  for (const angle of [-15, 0, 15])
    expect(JSON.stringify(told(angle))).not.toContain("from behind");
  expect(JSON.stringify(told(60))).toContain("from behind");
});

test("a camera that shows a back is turned until the face is seen, and a good one stays", () => {
  const { plan } = pair(1.6, PAIRS[0]!, {
    ...{ on: "bo", size: "close", from: [4, 2.4, 0.6], look: [0.8, 2.2, 0.6] },
  });
  const better = mendCamera(plan, "a")!;
  expect(better).toBeDefined();
  const { plan: mended } = pair(1.6, PAIRS[0]!, { on: "bo", ...better });
  expect(checkFilm(mended).faults.filter((one) => one.startsWith("shot a:"))).toEqual([]);
  expect(mendCamera(mended, "a")).toBeUndefined();
});
