import { expect, test } from "vitest";
import { Pace } from "../src/jobs/pace.ts";

test("nothing is said before enough was measured", () => {
  const pace = new Pace();
  expect(pace.left(0, 0)).toBe(null);
  expect(pace.left(0.5, 2000)).toBe(null);
  expect(pace.left(0.51, 60_000)).not.toBe(null);
  const slow = new Pace();
  slow.left(0, 0);
  expect(slow.left(0.01, 60_000)).toBe(null);
});

test("what is left follows from how fast it went", () => {
  const pace = new Pace();
  pace.left(0, 0);
  expect(pace.left(0.25, 60_000)).toBe(180_000);
  expect(pace.left(0.5, 180_000)).toBe(180_000);
});

test("work that starts further on, or once more, is measured from there", () => {
  const pace = new Pace();
  pace.left(0.2, 0);
  expect(pace.left(0.6, 40_000)).toBe(40_000);
  expect(pace.left(0.2, 50_000)).toBe(null);
  expect(pace.left(0.4, 70_000)).toBe(60_000);
});
