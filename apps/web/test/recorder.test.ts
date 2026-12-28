import { expect, test, vi } from "vitest";
import { whyNot } from "../src/dock/recorder.ts";

vi.hoisted(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", { getItem: () => null });
});
vi.mock("idb-keyval", () => ({ createStore: () => null }));

test.each([
  ["voice", "microphone"],
  ["camera", "camera"],
] as const)("each way that the %s fails says what to do", (kind, what) => {
  const names = ["NotAllowedError", "NotFoundError", "NotReadableError", "AbortError"];
  const texts = names.map((name) => whyNot({ name }, kind));
  expect(new Set(texts).size).toBe(names.length);
  for (const text of texts) expect(text).toMatch(new RegExp(`${what}.*try again`));
});

test("a screen that is not shared says what to choose", () => {
  expect(whyNot({ name: "NotAllowedError" }, "screen")).toMatch(
    /choose a screen, a window, or a tab/,
  );
});

test("a refused camera also names the microphone, which may be the one refused", () => {
  expect(whyNot({ name: "NotAllowedError" }, "camera")).toMatch(/the camera or the microphone/);
});
