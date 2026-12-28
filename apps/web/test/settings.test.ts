import { expect, it } from "vitest";
import { dollars, readDollars } from "../src/settings/words.ts";

it("writes amounts without rounding a small one to nothing", () => {
  expect([0, 0.004, 0.5, 1234.5].map(dollars)).toEqual([
    "$0.00",
    "under $0.01",
    "$0.50",
    "$1,234.50",
  ]);
});

it("reads an amount somebody typed", () => {
  expect(["10", " $2.50 ", "0", ""].map(readDollars)).toEqual([10, 2.5, 0, null]);
  for (const bad of ["ten", "-1", "1.234", "1e5", "100001"]) {
    expect(readDollars(bad)).toBeUndefined();
  }
});
