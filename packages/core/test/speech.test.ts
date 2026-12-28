import { expect, it } from "vitest";
import {
  applyOps,
  type CleanUp,
  emptyProject,
  findCleanUp,
  findWords,
  Op,
  phrases,
  rangeOfWords,
  type SpokenWord,
  spokenWords,
  wordsOf,
} from "../src/index.ts";

/** Two people, each recorded on a track of their own. Words are [text, startMs, endMs]. */
type Said = [text: string, startMs: number, endMs: number][];
const usual: CleanUp = { pausesOverMs: 500, leaveMs: 200, fillers: true };
function cuts(ana: Said, ben: Said, options = usual, language = "en") {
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

it("cuts a repeated take, but not what the other person says in between", () => {
  const ana: Said = [
    ["I", 0, 100],
    ["like", 100, 300],
    ["the", 300, 400],
    ["red", 400, 600],
    ["one.", 600, 900],
    ["I", 2000, 2100],
    ["like", 2100, 2300],
    ["the", 2300, 2400],
    ["red", 2400, 2600],
    ["car.", 2600, 4900],
  ];
  const found = cuts(ana, [["Why?", 1200, 1600]], { repeats: true });
  expect(found.map(([reason]) => reason)).toEqual(["repeat"]);
  expect(found[0]![2]).toBeLessThanOrEqual(1200);
});

it("leaves a whole repeated take when the other person talks over one word of it", () => {
  const ana: Said = [
    ["I", 0, 100],
    ["like", 100, 300],
    ["the", 300, 400],
    ["red", 400, 600],
    ["one.", 600, 900],
    ["I", 2000, 2100],
    ["like", 2100, 2300],
    ["the", 2300, 2400],
    ["red", 2400, 2600],
    ["car.", 2600, 4900],
  ];
  expect(cuts(ana, [["yeah", 650, 850]], { repeats: true })).toEqual([]);
});

/** Words said one after the other without a pause. The last one goes on to the end. */
function inOneBreath(text: string): Said {
  const words = text.split(" ");
  return words.map((word, i) => [word, i * 200, i + 1 < words.length ? (i + 1) * 200 : 4900]);
}

it("cuts the first of two attempts and keeps the whole second one", () => {
  const ana = inOneBreath("I think I think I know");
  expect(cuts(ana, [], { repeats: true })).toEqual([["repeat", 0, 400]]);
});

it("cuts whole attempts when the other person talks over the first of three", () => {
  const ana = inOneBreath("I like the I like the I like the red");
  expect(cuts(ana, [["yeah", 50, 150]], { repeats: true })).toEqual([["repeat", 600, 1200]]);
});

it("ends a sentence at a full-width mark", () => {
  const words = ["你好。", "真的？", "好！", "再见"].map((text, i) => ({
    ...{ text, startMs: i * 400, endMs: i * 400 + 390 },
    ...{ clipId: "a", clipEndMs: 2000 },
  }));
  expect(phrases(words).map((p) => p.text)).toEqual(["你好。", "真的？", "好！", "再见"]);
});

it("ends a sentence at an Urdu full stop or question mark", () => {
  const words = ["سلام۔", "کیسے؟", "اچھا"].map((text, i) => ({
    ...{ text, startMs: i * 400, endMs: i * 400 + 390 },
    ...{ clipId: "a", clipEndMs: 2000 },
  }));
  expect(phrases(words)).toHaveLength(3);
});

it("leaves words that are fillers only in English", () => {
  const german = inOneBreath("Dann sagte er um neun Uhr dass er kommt");
  expect(cuts(german, [], usual, "de")).toEqual([]);
  expect(cuts(inOneBreath("Eu tenho um carro e um gato"), [], usual, "pt")).toEqual([]);
  expect(cuts(inOneBreath("Er ist uh hier"), [], usual, "de")).toEqual([["filler", 400, 600]]);
  expect(cuts(inOneBreath("Water um goes er in"), []).map(([reason]) => reason)).toEqual([
    "filler",
    "filler",
  ]);
});

/** Words of 200 ms, one after another. */
const saidOn = (trackId: string, text: string, startMs = 0): SpokenWord[] =>
  text.split(" ").map((word, i) => ({
    ...{ text: word, startMs: startMs + i * 200, endMs: startMs + i * 200 + 200 },
    ...{ clipId: trackId, clipEndMs: 60_000, trackId },
  }));
const textOf = (words: SpokenWord[]) => words.map((w) => w.text).join(" ");

it("finds what one person says while another talks", () => {
  const words = [...saidOn("ana", "I think we should"), ...saidOn("ben", "no way", 250)];
  words.sort((a, b) => a.startMs - b.startMs);
  expect(findWords(words, "I think we should").map(textOf)).toEqual(["I think we should"]);
  const [noWay] = findWords(words, "no way");
  const [from, to] = rangeOfWords(words, noWay!);
  expect(from).toBeLessThan(to);
});

it("finds words of a script without spaces, however they are split", () => {
  const words = saidOn("ana", "我 喜 欢 剪辑 喜 欢 你");
  expect(findWords(words, "喜欢").map(textOf)).toEqual(["喜 欢", "喜 欢"]);
  expect(findWords(words, "欢剪").map(textOf)).toEqual(["欢 剪辑"]);
  expect(findWords(words, "讨厌")).toEqual([]);
  expect(findWords(saidOn("ana", "a part"), "apart")).toEqual([]);
});

it("gives each of many clips of a long talk its own words", () => {
  const words = Array.from({ length: 27_000 }, (_, i) => {
    return { text: `w${i}`, startMs: i * 400, endMs: i * 400 + 300 };
  });
  const size = { durationMs: 10_800_000, width: null, height: null, hasAudio: true };
  const clips = Array.from({ length: 2500 }, (_, i) => {
    const place = { startMs: i * 2000, inMs: i * 4000, durationMs: 1000, speed: 2 };
    return { id: `c${i}`, type: "audio", assetId: "talk", ...place };
  });
  const track = { id: "voice", kind: "audio", role: "voice", name: "Voice" };
  const doc = applyOps(emptyProject(), [
    Op.parse({ type: "asset.add", asset: { id: "talk", kind: "audio", name: "Talk", ...size } }),
    Op.parse({ type: "track.add", track }),
    ...clips.map((clip) => Op.parse({ type: "clip.add", trackId: "voice", clip })),
  ]);
  const found = spokenWords(doc, new Map([["talk", words]]));
  // Each clip plays two seconds of the talk, which hold five words, and starts at the tenth after it.
  expect(found).toHaveLength(2500 * 5);
  expect(textOf(found.slice(5, 10))).toBe("w10 w11 w12 w13 w14");
  expect(found[5]).toMatchObject({ startMs: 2000, endMs: 2150, clipId: "c1", trackId: "voice" });
});
