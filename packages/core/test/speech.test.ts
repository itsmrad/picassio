import { expect, it } from "vitest";
import {
  applyOps,
  emptyProject,
  findCleanUp,
  Op,
  rangeOfWords,
  spokenWords,
} from "../src/index.ts";

/** Two people, each recorded on a track of their own. Words are [text, startMs, endMs]. */
type Said = [text: string, startMs: number, endMs: number][];
function cuts(ana: Said, ben: Said) {
  const people = { ana, ben };
  const ops = Object.keys(people).flatMap((id) => [
    {
      type: "asset.add",
      asset: {
        ...{ id, kind: "audio", name: id, durationMs: 5000 },
        ...{ width: null, height: null, hasAudio: true },
      },
    },
    { type: "track.add", track: { id: `trk_${id}`, kind: "audio", role: "voice", name: id } },
    {
      type: "clip.add",
      trackId: `trk_${id}`,
      clip: { type: "audio", id: `clip_${id}`, assetId: id, startMs: 0, durationMs: 5000 },
    },
  ]);
  const doc = applyOps(
    emptyProject(),
    ops.map((op) => Op.parse(op)),
  );
  const heard = Object.entries(people).map(([id, said]) => {
    return [id, said.map(([text, startMs, endMs]) => ({ text, startMs, endMs }))] as const;
  });
  const options = { pausesOverMs: 500, leaveMs: 200, fillers: true };
  return findCleanUp(doc, spokenWords(doc, new Map(heard)), options)
    .filter((cut) => cut.endMs < 4000)
    .map((cut) => [cut.reason, cut.startMs, cut.endMs]);
}

it("leaves a filler that is said while someone else talks", () => {
  const ana: Said = [
    ["Water", 0, 900],
    ["goes", 900, 1800],
    ["in.", 1800, 4900],
  ];
  expect(cuts(ana, [["mhm", 1000, 1400]])).toEqual([]);
});

it("sees no pause while the other person is still in the middle of a word", () => {
  const ana: Said = [
    ["Slowly", 0, 1900],
    ["now.", 1950, 4900],
  ];
  expect(cuts(ana, [["yes", 100, 400]])).toEqual([]);
});

it("still cuts a filler that nobody talks over", () => {
  const ana: Said = [
    ["Water", 0, 900],
    ["um", 1000, 1300],
    ["goes.", 1400, 4900],
  ];
  expect(cuts(ana, [["yes", 100, 400]])).toEqual([["filler", 975, 1325]]);
});

it("cuts a word that someone else talks over, and no more of what they say", () => {
  const word = (text: string, startMs: number, endMs: number) => ({
    ...{ text, startMs, endMs },
    ...{ clipId: "clip", clipEndMs: 5000 },
  });
  const over = word("well", 1000, 1600);
  const inside = word("yes", 1100, 1400);
  const words = [word("Hello", 200, 700), over, inside, word("Right", 2000, 2400)];
  expect(rangeOfWords(words, [inside])).toEqual([1100, 1400]);
  expect(rangeOfWords(words, [over, inside])).toEqual([960, 1920]);
  expect(rangeOfWords(words, [over])).toEqual([960, 1600]);
});
