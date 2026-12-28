import { describe, expect, it } from "vitest";
import { createSearch } from "../src/ui/search.ts";

const names = [
  "Split at playhead",
  "Delete",
  "Duplicate",
  "Zoom in",
  "Zoom out",
  "Theme: Dark",
  "Snapping on or off",
  "दिवाली की रात.mp4",
  "फ़िल्म",
  "Café_final.mov",
];
const find = (typed: string) =>
  createSearch(names.map((label) => ({ label })))(typed).map((item) => item.label);

describe("search", () => {
  it("shows everything until something is typed", () => {
    expect(find("  ")).toHaveLength(names.length);
    expect(find("?!")).toEqual([]);
  });
  it("finds the beginning of words, in any order, without their spaces", () => {
    expect(find("zoo")).toEqual(["Zoom in", "Zoom out"]);
    expect(find("out zoom")).toEqual(["Zoom out"]);
    expect(find("zoomout")[0]).toBe("Zoom out");
    expect(find("dark")[0]).toBe("Theme: Dark");
    expect(find("cafe final")).toEqual(["Café_final.mov"]);
  });
  it("forgives typing mistakes, after what fits exactly", () => {
    for (const typed of ["splt", "spilt", "aplit", "pslit"])
      expect(find(typed)[0]).toBe("Split at playhead");
    expect(find("delte")[0]).toBe("Delete");
    expect(find("duplciate")[0]).toBe("Duplicate");
    expect(find("snaping")[0]).toBe("Snapping on or off");
    expect(find("xyzzy")).toEqual([]);
  });
  it("finds other words for a thing, and × typed as x", () => {
    const search = createSearch([
      { label: "Playback speed 2×" },
      { label: "Show the area that apps leave free", also: "safe area guides" },
    ]);
    expect(search("2x").map((i) => i.label)).toEqual(["Playback speed 2×"]);
    for (const typed of ["safe area", "guides"]) expect(search(typed)[0]?.also).toBeTruthy();
  });
  it("finds Hindi names, with and without the dot, and with a wrong vowel sign", () => {
    expect(find("दिवाली")).toEqual(["दिवाली की रात.mp4"]);
    expect(find("दीवाली")[0]).toBe("दिवाली की रात.mp4");
    expect(find("रात")).toEqual(["दिवाली की रात.mp4"]);
    expect(find("फिल्म")).toEqual(["फ़िल्म"]);
    expect(find("\u095Eिल्म")).toEqual(["फ़िल्म"]);
  });
});
