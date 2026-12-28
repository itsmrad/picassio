import { expect, test } from "vitest";
import { explain } from "../src/pages/explain-sign-in.ts";
import { isLoadError } from "../src/ui/boundary.tsx";

test("a refused sign-in says whose fault it was", () => {
  expect(explain({ status: 0 }).text).toContain("connection");
  expect(explain({ status: 429, code: "TOO_MANY_GUESSES" }).text).toContain("15 minutes");
  expect(explain({ status: 500 }).text).toContain("on our side");
  expect(explain({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD" }).text).toContain("wrong");
});

test("knows a file that did not load in every browser", () => {
  for (const text of [
    "Failed to fetch dynamically imported module: http://localhost/assets/editor.js",
    "error loading dynamically imported module: http://localhost/assets/editor.js",
    "Importing a module script failed.",
  ]) {
    expect(isLoadError(new TypeError(text))).toBe(true);
  }
  expect(isLoadError(new TypeError("x is undefined"))).toBe(false);
});
