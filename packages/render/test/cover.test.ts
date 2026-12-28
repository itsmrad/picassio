import { expect, test } from "vitest";
import { withCover } from "../src/index.ts";
import { render } from "./node.ts";
import { caption, project, text } from "./scenes.ts";

const doc = project({
  trk_overlay: [text("a", { startMs: 0, durationMs: 5000 })],
  trk_captions: [caption("c", { startMs: 0, durationMs: 5000 })],
});
const drawn = (cover: typeof doc, ms: number) => render(cover, ms, 480).toBuffer("image/png");

test("a cover has the title and no captions, and leaves the project alone", () => {
  const before = structuredClone(doc);
  const bare = withCover(doc, " ", 1000);
  expect(bare.tracks.some((track) => track.role === "captions")).toBe(false);
  expect(drawn(bare, 1000)).not.toEqual(drawn(doc, 1000));
  expect(drawn(withCover(doc, "Why rivers bend", 1000), 1000)).not.toEqual(drawn(bare, 1000));
  expect(doc).toEqual(before);
});

test("the title has settled at any moment, also at the start and the end", () => {
  const first = drawn(withCover(doc, "Why rivers bend", 0), 0);
  for (const ms of [500, 2500, 4999]) {
    expect(drawn(withCover(doc, "Why rivers bend", ms), ms)).toEqual(first);
  }
});
