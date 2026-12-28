import { expect, test } from "vitest";
import { chaptersFrom } from "../src/index.ts";

const list = (marks: [seconds: number, title: string][], lengthS: number) =>
  chaptersFrom(
    marks.map(([s, title]) => ({ atMs: s * 1000, title })),
    lengthS * 1000,
  ).map(({ atMs, title }) => `${atMs / 1000} ${title}`);

test("chapters start at zero, in order, on whole seconds", () => {
  expect(
    list(
      [
        [41.9, "Rinse"],
        [2.5, "Beans"],
        [20.2, "Pour\n slowly"],
      ],
      60,
    ),
  ).toEqual(["0 Beans", "20 Pour slowly", "41 Rinse"]);
  expect(
    list(
      [
        [15, "Grind"],
        [30, "Pour"],
      ],
      60,
    ),
  ).toEqual(["0 Start", "15 Grind", "30 Pour"]);
});

test("one shorter than ten seconds is left out, also the last and one without a name", () => {
  const marks: [number, string][] = [
    [0, "A"],
    [9.9, "Soon"],
    [10, "B"],
    [15, " "],
    // Ten seconds apart, but written as 0:20 and 0:29.
    [20.9, "C"],
    [29.9, "D"],
  ];
  expect(list(marks, 39)).toEqual(["0 A", "10 B", "20 C"]);
  expect(list([...marks, [55, "End"]], 60)).toEqual(["0 A", "10 B", "20 C"]);
});

test("there are none when fewer than three are left", () => {
  expect(
    list(
      [
        [0, "A"],
        [10, "B"],
      ],
      60,
    ),
  ).toEqual([]);
  expect(list([], 60)).toEqual([]);
});
