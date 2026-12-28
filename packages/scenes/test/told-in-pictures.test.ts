import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { viewAt } from "../src/camera.ts";
import { checkFilm, clearOfFaces } from "../src/check.ts";
import { project } from "../src/fit.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";

const film = (own: Partial<FilmInput>) =>
  planFilm(
    Film.parse({
      title: "Test",
      cast: { ivy: { kind: "person" }, tom: { kind: "person", hat: "witch" } },
      places: {
        yard: {
          props: [{ prop: "rock", id: "rock", at: [0.8, 0, 1.6], size: 0.5 }],
          people: { ivy: { at: [0, 0.6] }, tom: { at: [1.9, 0.4] } },
        },
      },
      shots: [],
      ...own,
    }),
  ).plan;
const flaws = (own: Partial<FilmInput>) => checkFilm(film(own)).flaws.join("\n");

test("a thing that is named and not seen is told", () => {
  const says = [{ who: "ivy", text: "I baked one cake." }];
  const shot = { id: "a", place: "yard", says };
  expect(flaws({ shots: [shot] })).toContain('shot a: "cake." is said, and there is no cake');
  const people = { ivy: { holds: "cake" } };
  expect(flaws({ shots: [{ ...shot, people }] })).not.toContain("is said");
});

test("what is heard to fall is seen to fall in the same shot", () => {
  const sounds = [{ sound: "thud-soft", word: "THUD", at: 0.5 }];
  const shot = { id: "a", place: "yard", seconds: 2, sounds };
  expect(flaws({ shots: [{ ...shot, does: [{ who: "ivy", do: "look", to: "rock" }] }] })).toContain(
    "THUD is heard, and what makes it is not in this shot",
  );
  expect(flaws({ shots: [{ ...shot, does: [{ who: "rock", do: "shake" }] }] })).not.toContain(
    "is heard, and",
  );
});

test("the last picture shows how it ended", () => {
  const ends = (does: FilmInput["shots"][number]["does"]) =>
    flaws({
      shots: ["a", "b", "c", "d"].map((id) => ({ id, place: "yard", seconds: 1, does })),
    });
  expect(ends([{ who: "ivy", do: "stare" }])).toContain("shot d: it is the last picture, and some");
  expect(ends([{ who: "ivy", do: "hug", to: "tom" }])).not.toContain("only waits");
});

test("a tall hat is whole in every size but the eyes", () => {
  for (const size of ["close", "medium", "full", "wide", "place"] as const) {
    const [shot] = film({
      shots: [{ id: "a", place: "yard", seconds: 1, camera: { on: "tom", size } }],
    }).shots;
    const view = viewAt(new Acting(shot!), 0.5, "9:16");
    expect(project(view, 9 / 16, [1.9, 3.62, 0.4]).y, size).toBeGreaterThan(0);
  }
});

test("words do not lie on the thing that somebody uses", () => {
  const plan = film({
    shots: [
      { id: "a", place: "yard", seconds: 2, does: [{ who: "ivy", do: "pick-up", thing: "rock" }] },
    ],
  });
  const acting = new Acting(plan.shots[0]!);
  const [x, y, z] = acting.prop("rock", 0.4).at;
  const { x: across, y: down } = project(viewAt(acting, 0.4, "9:16"), 9 / 16, [x, y + 0.2, z]);
  const box = { x: across, wide: 0.3, high: 0.08 };
  expect(
    clearOfFaces(
      plan,
      [0.4],
      [
        { ...box, y: down },
        { ...box, y: 0.97 },
      ],
    ).y,
  ).toBe(0.97);
});
