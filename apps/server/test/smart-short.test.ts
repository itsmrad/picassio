import {
  applyOps,
  captionLook,
  emptyProject,
  Op,
  type ProjectDoc,
  projectDurationMs,
  spokenWords,
  wordsOf,
} from "@picassio/core";
import { expect, test } from "vitest";
import {
  captionBand,
  captionPlace,
  headsIn,
  loudIn,
  movingIn,
  tighten,
  titleOps,
  titlePlace,
} from "../src/smart/short.ts";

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
  expect(placeWith([face(0.2)])).toBeGreaterThan(0.33);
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
    titlePlace(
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
  const tight = applyOps(doc, tighten(doc, spokenWords(doc, said), { gone: [[1950, 3900]] }));
  const kept = spokenWords(tight, said).map((w) => w.text);
  expect(kept).toEqual(["We", "love", "the", "moon.", "Truly."]);
});

test("after a word stays more than before the next one, so that no ending is cut off", () => {
  const doc = talk();
  const words = [word("Space.", 10_100), word("Big.", 15_000), word("Really.", 29_500)];
  const said = new Map([["ast_1", wordsOf({ language: "en", words })]]);
  const tight = applyOps(doc, tighten(doc, spokenWords(doc, said)));
  const [first, second] = tight.tracks.find((t) => t.role === "main")!.clips;
  expect(first).toMatchObject({ inMs: 10_000, durationMs: 400 + 240 });
  expect(second).toMatchObject({ inMs: 15_000 - 100 });
});

/** What is still heard of these words, one every 350 ms from the start of the clip. */
function kept(text: string) {
  const doc = talk();
  const words = text.split(" ").map((t, i) => word(t, 10_100 + i * 350));
  const said = new Map([["ast_1", wordsOf({ language: "en", words })]]);
  const tight = applyOps(doc, tighten(doc, spokenWords(doc, said)));
  return spokenWords(tight, said)
    .map((w) => w.text)
    .join(" ");
}

test("what a speaker says again on purpose stays, and only a stutter goes", () => {
  for (const speech of [
    "We shall fight on the beaches. We shall fight on the landing grounds.",
    "You need to learn sales. You need to learn code. You need to learn patience.",
    "Never give up. Never give up.",
    "That is what it is. Is it hard?",
  ]) {
    expect(kept(speech)).toBe(speech);
  }
  expect(kept("We we should go to to the moon.")).toBe("we should go to the moon.");
});

test("a pause stays while something is heard or shown, and goes when nothing is", () => {
  const doc = talk();
  const words = [word("Listen.", 10_100), word("Great.", 20_000)];
  const spoken = spokenWords(doc, new Map([["ast_1", wordsOf({ language: "en", words })]]));
  const lengthWith = (isBusy?: (from: number, to: number) => boolean) =>
    projectDurationMs(applyOps(doc, tighten(doc, spoken, { isBusy })));
  // The end of the clip is a pause too.
  expect(lengthWith()).toBeLessThan(2000);
  expect(lengthWith((from) => from < 5000)).toBeGreaterThan(10_000);

  // Talk, then six seconds of laughter, and then a quiet room with one cough.
  const peaks = new Uint8Array(3000).fill(150, 0, 1000).fill(5, 1000);
  for (let i = 1000; i < 1600; i++) peaks[i] = i % 2 ? 90 : 10;
  peaks.fill(200, 2200, 2220);
  expect(loudIn(peaks)(10_000, 16_000)).toBe(true);
  expect(loudIn(peaks)(17_000, 29_000)).toBe(false);
  expect(loudIn(undefined)(0, 1000)).toBe(false);

  const sights = Array.from({ length: 80 }, (_, i) => ({
    ...{ atMs: i * 125, faces: [], things: [] },
    // Hands show something for five seconds. Then nothing moves, but there is one cut.
    moved: i < 40 ? 0.1 : i === 60 ? 0.9 : 0.01,
  }));
  expect(movingIn({ sights, cuts: [] })(0, 5000)).toBe(true);
  expect(movingIn({ sights, cuts: [] })(5000, 10_000)).toBe(false);
  // Somebody near the camera moves a lot by only sitting there.
  const near = sights.map(({ atMs }, i) => ({
    ...{ atMs, faces: [face(0.4)], things: [] },
    moved: i < 60 ? 0.1 : 0.3,
  }));
  expect(movingIn({ sights: near, cuts: [] })(0, 5000)).toBe(false);
  expect(movingIn({ sights: near, cuts: [] })(7500, 10_000)).toBe(true);
});

test("captions keep off faces, and the title keeps off the captions", () => {
  const style = captionLook({ canvas: { width: 1080, height: 1920 } }, "bold");
  const isFree = ([from, to]: [number, number], y: number) => {
    const [top, bottom] = captionBand({ ...style, y });
    return bottom <= from || top >= to;
  };
  expect(captionPlace(style, [[0.15, 0.4]])).toBe(style.y);
  const low: [number, number] = [0.42, 0.8];
  const y = captionPlace(style, [low]);
  expect(isFree(low, y)).toBe(true);
  const title = titlePlace([low], 0.06, captionBand({ ...style, y }));
  expect(isFree([title - 0.03, title + 0.03], y)).toBe(true);
  // A face that fills the picture is under them wherever they stand.
  expect(captionPlace(style, [[0, 1]])).toBe(style.y);
});
