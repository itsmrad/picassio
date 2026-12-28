import { expect, test } from "vitest";
import { keyAddress } from "../src/settings/key-link.tsx";
import { readCount } from "../src/settings/usage-limits.tsx";

test("an empty number is no limit, and anything else has to be a whole one", () => {
  expect([readCount(" "), readCount("40")]).toEqual([null, 40]);
  for (const wrong of ["0", "-1", "2.5", "many", "1e3"]) expect(readCount(wrong)).toBeUndefined();
});

test("a limit that somebody set leads to where it is set", () => {
  for (const said of [
    "Stopped at your limit of 40 steps. Change it in Settings.",
    "Stopped because 20% or less of your plan is left. Change it in Settings.",
  ])
    expect(keyAddress(said)).toBe("/settings/usage-limits");
  expect(keyAddress("Add a key for Anthropic in Settings.")).toBe("/settings/your-keys#anthropic");
});
