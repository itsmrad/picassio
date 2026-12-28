import {
  applyOps,
  emptyProject,
  Op,
  type ProjectDoc,
  projectDurationMs,
  spokenWords,
  wordsOf,
} from "@picassio/core";
import { expect, test } from "vitest";
import { headsIn, quietPlace, tighten, titleOps } from "../src/smart/short.ts";

const word = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 300 });
/** A wide talk of 20 seconds that fills a tall frame. */
function talk(): ProjectDoc {
  const asset = { id: "ast_1", kind: "video", name: "talk", durationMs: 60_000 };
  const clip = { type: "video", id: "clip_1", assetId: "ast_1", startMs: 0, inMs: 10_000 };
  return applyOps(
    emptyProject(),
    [
      { type: "project.update", canvas: { width: 1080, height: 1920 } },
      { type: "asset.add", asset: { ...asset, width: 1920, height: 1080, hasAudio: true } },
      {
        type: "clip.add",
        trackId: "trk_main",
        clip: { ...clip, durationMs: 20_000, transform: { fit: "cover" } },
      },
    ].map((op) => Op.parse(op)),
  );
}
const face = (y: number, x = 0.5) => ({ x, y, w: 0.1, h: 0.2, score: 1, talk: 0 });
const seen = (faces: ReturnType<typeof face>[]) => ({
  sights: [{ atMs: 11_000, faces, things: [] }],
  cuts: [],
});

test("dead air, um, and a word said twice are cut out, and the rest stays in order", () => {
  const doc = talk();
  const words = wordsOf({
    language: "en",
    words: [
      word("Space", 10_100),
      word("um", 10_500),
      word("is", 11_000),
      word("is", 11_400),
      word("big.", 11_800),
      word("Really.", 16_000),
      word("Big.", 29_500),
    ],
  });
  const said = new Map([["ast_1", words]]);
  const tight = applyOps(doc, tighten(doc, spokenWords(doc, said)));
  expect(spokenWords(tight, said).map((w) => w.text)).toEqual([
    "Space",
    "is",
    "big.",
    "Really.",
    "Big.",
  ]);
  expect(projectDurationMs(tight)).toBeLessThan(4000);
});

test("the title keeps off the face", () => {
  const doc = talk();
  const placeWith = (faces: ReturnType<typeof face>[]) => {
    const made = applyOps(doc, titleOps(doc, "Nobody tells you this", seen(faces)));
    const title = made.tracks.flatMap((t) => t.clips).find((c) => c.type === "text")!;
    expect(title).toMatchObject({ startMs: 0, text: "Nobody tells you this" });
    return title.transform.y;
  };
  expect(placeWith([])).toBeLessThan(0.25);
  expect(placeWith([face(0.55)])).toBeLessThan(0.25);
  expect(placeWith([face(0.2)])).toBeGreaterThan(0.35);
  // Somebody who is outside the tall frame is not hidden.
  expect(placeWith([face(0.2, 0.05)])).toBeLessThan(0.25);
});

test("heads are measured as the frame shows them", () => {
  expect(headsIn(talk(), seen([face(0.4)]), 4000)).toEqual([
    [expect.closeTo(0.25), expect.closeTo(0.51)],
  ]);
  expect(headsIn(talk(), seen([face(0.4)]), 500)).toEqual([]);
});

test("where every place hides a head, the title takes the one that hides the fewest", () => {
  expect(
    quietPlace(
      [
        [0.1, 0.5],
        [0.1, 0.35],
        [0.1, 0.35],
      ],
      0.08,
    ),
  ).toBeGreaterThan(0.38);
});

test("a line that was left out goes, also when it was said before", () => {
  const doc = talk();
  const words = [
    ...["We", "love", "the", "moon."].map((t, i) => word(t, 10_100 + i * 350)),
    ...["We", "love", "the", "sea."].map((t, i) => word(t, 12_000 + i * 350)),
    word("Truly.", 14_000),
  ];
  const said = new Map([["ast_1", wordsOf({ language: "en", words })]]);
  const tight = applyOps(doc, tighten(doc, spokenWords(doc, said), [[1950, 3900]]));
  const kept = spokenWords(tight, said).map((w) => w.text);
  expect(kept).toEqual(["We", "love", "the", "moon.", "Truly."]);
});
