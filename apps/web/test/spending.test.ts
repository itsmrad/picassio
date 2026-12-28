import { expect, test } from "vitest";
import { rest } from "../src/settings/spending.tsx";

test("projects that are not listed still add up to the total", () => {
  const listed = [
    { usd: 2, calls: 3, unpricedCalls: 0 },
    { usd: 1, calls: 1, unpricedCalls: 1 },
  ];
  expect(rest({ usd: 3.5, calls: 9, unpricedCalls: 1 }, listed)).toEqual({
    usd: 0.5,
    calls: 5,
    unpricedCalls: 0,
  });
});
