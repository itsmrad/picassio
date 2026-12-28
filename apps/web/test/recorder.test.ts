import { expect, test, vi } from "vitest";
import { whyNot } from "../src/dock/recorder.ts";

vi.hoisted(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", { getItem: () => null });
});
vi.mock("idb-keyval", () => ({ createStore: () => null }));

test("each way that a microphone fails says what to do", () => {
  const names = ["NotAllowedError", "NotFoundError", "NotReadableError", "AbortError"];
  const texts = names.map((name) => whyNot({ name }));
  expect(new Set(texts).size).toBe(names.length);
  for (const text of texts) expect(text).toMatch(/try again/);
});
