import { expect, it } from "vitest";
import { applyOps, emptyProject, findCleanUp, Op, spokenWords, wordsOf } from "../src/index.ts";

/** Two people, each recorded on a track of their own. Words are [text, startMs, endMs]. */
type Said = [text: string, startMs: number, endMs: number][];
function cuts(ana: Said, ben: Said, language = "en") {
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
    const words = said.map(([text, startMs, endMs]) => ({ text, startMs, endMs }));
    return [id, wordsOf({ language, words })] as const;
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

it("leaves words that are fillers only in English", () => {
  const inOneBreath = (text: string): Said => {
    const words = text.split(" ");
    return words.map((word, i) => [word, i * 300, i + 1 < words.length ? (i + 1) * 300 : 4900]);
  };
  const german = inOneBreath("Dann sagte er um neun Uhr dass er kommt");
  expect(cuts(german, [], "de")).toEqual([]);
  expect(cuts(inOneBreath("Eu tenho um carro e um gato"), [], "pt")).toEqual([]);
  expect(cuts(inOneBreath("Er ist uh hier"), [], "de")).toEqual([["filler", 600, 900]]);
  expect(cuts(inOneBreath("Water um goes er in"), []).map(([reason]) => reason)).toEqual([
    "filler",
    "filler",
  ]);
});
