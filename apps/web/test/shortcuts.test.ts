import { describe, expect, it } from "vitest";
import { matches, showShortcut } from "../src/ui/shortcuts.ts";

const press = (key: string, more: Partial<KeyboardEvent> = {}) =>
  ({
    key,
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...more,
  }) as KeyboardEvent;

describe("matches", () => {
  it("takes Command on a Mac and Ctrl elsewhere as mod", () => {
    expect(matches("mod+z", press("z", { metaKey: true }), true)).toBe(true);
    expect(matches("mod+z", press("z", { ctrlKey: true }), true)).toBe(false);
    expect(matches("mod+z", press("z", { ctrlKey: true }), false)).toBe(true);
  });
  it("tells undo from redo", () => {
    const redo = press("Z", { ctrlKey: true, shiftKey: true });
    expect(matches("mod+z", redo, false)).toBe(false);
    expect(matches("mod+shift+z", redo, false)).toBe(true);
  });
  it("finds a character that needs Shift", () => {
    expect(matches("?", press("?", { shiftKey: true }), false)).toBe(true);
    expect(matches("mod++", press("+", { ctrlKey: true, shiftKey: true }), false)).toBe(true);
  });
  it("works on keyboards without Latin letters", () => {
    expect(matches("n", press("т", { code: "KeyN" }), false)).toBe(true);
  });
  it("knows arrows and space", () => {
    expect(matches("shift+left", press("ArrowLeft", { shiftKey: true }), false)).toBe(true);
    expect(matches("space", press(" "), false)).toBe(true);
  });
});

it("shows shortcuts the way each system writes them", () => {
  expect(showShortcut("mod+shift+z", true)).toBe("⇧⌘Z");
  expect(showShortcut("mod+shift+z", false)).toBe("Ctrl+Shift+Z");
});
