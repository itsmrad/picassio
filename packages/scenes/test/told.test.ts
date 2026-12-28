import * as THREE from "three";
import { expect, test, vi } from "vitest";
import { checkFilm } from "../src/check.ts";
import { contactsOf } from "../src/foley/contacts.ts";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { checkPace } from "../src/pace.ts";
import {
  airOf,
  BEAT,
  groundAt,
  OBSTACLES,
  obstacleAt,
  onCourse,
  SPEED,
  startOf,
} from "../src/run/course.ts";
import { buildCourse } from "../src/run/set.ts";
import { RUNNER, runFilm } from "../src/run/tell.ts";
import { shown } from "../src/two/board.ts";
import { phrasesOf } from "../src/two/phrases.ts";
import { twoFilm } from "../src/two/tell.ts";

/** Films whose shots are chosen by code: a story over a run, and two who explain something. */

const cat = runFilm({
  title: "Two names",
  runner: { hair: "short", outfit: "hoodie", top: "#2f7de1" },
  cast: {
    miso: { kind: "animal", animal: "cat" },
    rosa: { kind: "person", hair: "bun", outfit: "shawl" },
  },
  lines: [
    {
      text: "I found out my neighbour has been *feeding my cat* for three years under another name.",
    },
    { text: "My cat is called Miso.", shows: [{ who: "miso", how: "runs" }] },
    { text: "But he got rounder. The vet put him on a diet.", feeling: "suspicious" },
    {
      text: "The door opened, and Rosa said: Gerald, you are late again.",
      shows: [{ who: "rosa", how: "stands", holds: "bowl", does: "wave" }],
    },
    { text: "Now we share him. He eats twice, and answers to neither of us." },
  ],
});
const card = twoFilm({
  title: "Interest",
  cast: { max: { kind: "person", head: "fox" }, bo: { kind: "person", head: "bear" } },
  lines: [
    { who: "max", text: "I only paid the minimum. I am a genius.", board: { big: "₹10,000" } },
    {
      ...{ who: "bo", text: "It grows three percent a month.", reacts: "scared" },
      board: {
        bars: [
          { label: "now", value: 10000 },
          { label: "1 year", value: 14258 },
        ],
        unit: "₹",
      },
    },
    { who: "max", text: "So the shoes had babies?" },
    { who: "bo", text: "You owe fourteen thousand, for one pair of shoes.", reacts: "crying" },
    { who: "max", text: "Can I return the babies?", board: {} },
  ],
});
const planOf = (film: FilmInput) => planFilm(Film.parse(film));

test("nobody on a course is ever under the ground, or jumps from one spot to another", () => {
  for (const name of ["a", "Two names", "x9"]) {
    let last = onCourse(name, 0);
    for (let t = 0; t < 60; t += 1 / 60) {
      const now = onCourse(name, t);
      expect(now.up).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.abs(now.up - last.up)).toBeLessThan(0.35);
      expect(Math.abs(now.x - last.x)).toBeLessThan(0.12);
      last = now;
    }
  }
});

test("after each obstacle the feet stand on the ground that goes on there", () => {
  for (let i = 0; i < 40; i++) {
    const kind = obstacleAt("a", i);
    expect(OBSTACLES).toContain(kind);
    const over = startOf(i) / startOf(0) - 1;
    const first = startOf(1) - startOf(0);
    const time = (startOf(i) / first) * BEAT + airOf(kind) + 0.01;
    expect(over).toBeGreaterThanOrEqual(0);
    expect(onCourse("a", time)).toMatchObject({ i, k: 1, up: groundAt("a", i).up });
  }
});

test("a line becomes phrases that each get a picture, and no word is lost", () => {
  const text =
    "So last Tuesday I followed him, three doors down. He stopped and shouted once. Wow.";
  expect(phrasesOf(text)).toEqual([
    "So last Tuesday I followed him, three doors down.",
    "He stopped and shouted once. Wow.",
  ]);
  expect(phrasesOf(text).join(" ")).toBe(text);
  expect(phrasesOf(text, 8)[0]).toBe("So last Tuesday I followed him,");
  expect(phrasesOf("Gerald.")).toEqual(["Gerald."]);
});

test.each([
  ["run", cat],
  ["two", card],
] as const)("a film of the way %s can be filmed as code makes it", (way, film) => {
  const { plan, problems } = planOf(film);
  expect(problems).toEqual([]);
  expect(checkFilm(plan).faults).toEqual([]);
  expect(checkPace(plan, way)).toEqual([]);
  expect(plan.shots.every(({ seconds }) => seconds > 0.4 && seconds < 7)).toBe(true);
});

test("the run opens with the first sentence as a post, and brings in whom the words speak of", () => {
  expect(cat.card).toEqual({
    name: "Anonymous",
    text: "I found out my neighbour has been feeding my cat for three years under another name.",
  });
  const { plan } = planOf(cat);
  const rosa = plan.shots.filter(({ cast }) => cast.rosa);
  expect(rosa.length).toBe(1);
  expect(plan.shots.every(({ cast }) => cast[RUNNER])).toBe(true);
  // The course goes on over the cuts.
  const [a, b] = plan.shots;
  expect(b!.course!.start).toBeCloseTo(a!.course!.start + a!.seconds, 5);
});

test("whoever stands beside the course is passed after the words name them", () => {
  const { shots } = runFilm({
    ...{ title: "Late", runner: {}, cast: { vet: { kind: "person" } } },
    lines: [
      {
        text: "He got heavier every single month. So I went and asked the vet about it.",
        shows: [{ who: "vet", how: "stands" }],
      },
    ],
  });
  expect(shots.map(({ people }) => !!people?.vet)).toEqual([false, true]);
  const [, ahead] = shots[1]!.people!.vet!.at!;
  // "the vet" are the sixth and seventh word, more than two seconds in.
  expect(ahead / SPEED).toBeGreaterThan(2.2);
  expect(ahead / SPEED).toBeLessThan(4);
});

test("the course is built without a word of complaint, also where nothing stands on it", () => {
  // A film is refused when its browser complains.
  const complained = vi.spyOn(console, "error").mockImplementation(() => {});
  const [shot] = planOf(cat).plan.shots;
  const { root } = buildCourse(shot!);
  for (const t of [0, 6, 12, 18])
    root.userData.live(t, new THREE.Vector3(0, 4, 7), new THREE.Vector3(), new THREE.Scene());
  expect(complained).not.toHaveBeenCalled();
  complained.mockRestore();
});

test("a run is heard: steps, and a landing for each jump", () => {
  const { plan } = planOf(cat);
  const all = plan.shots.flatMap((shot) => contactsOf(shot));
  expect(all.length).toBeGreaterThan(plan.seconds * 2);
  expect(all.filter(({ louder }) => louder === 6).length).toBeGreaterThan(plan.seconds / 3);
});

test("a board stays until the next one, is new once, and can be taken away", () => {
  const boards = card.shots.map(({ board }) => board && [board.big ?? "bars", board.isNew]);
  expect(boards[0]).toEqual(["₹10,000", true]);
  expect(boards.filter((one) => one?.[0] === "bars" && one[1]).length).toBe(1);
  expect(boards.at(-1)).toBeUndefined();
  // Nobody stands before a board that is cut off or empty.
  for (const { board, place, camera } of card.shots) {
    if (board) expect(camera!.from).toBeDefined();
    if (!camera!.from) expect(place).toBe("near");
  }
});

test("numbers are written as the money of the country", () => {
  expect(shown("₹", 142580, 142580)).toBe("₹1,42,580");
  expect(shown("$", 1200.4, 1201)).toBe("$1,200");
  expect(shown("%", 3.5, 3.5)).toBe("3.5%");
  expect(shown("days", 40, 40)).toBe("40 days");
});
