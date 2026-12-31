import { applyOps, emptyProject, Op, type SpokenWord } from "@picassio/core";
import { expect, test } from "vitest";
import { afterCut, between, findTakes } from "../src/agent/takes.ts";

/** "word@start-end" in seconds. */
const say = (script: string): SpokenWord[] =>
  script.split(/\s+/).map((part) => {
    const [text, times] = part.split("@") as [string, string];
    const [startMs, endMs] = times.split("-").map((s) => Math.round(Number(s) * 1000));
    const at = { startMs: startMs!, endMs: endMs! };
    return { text, ...at, language: "en", clipId: "clip_talk01", clipEndMs: 20_000 };
  });

const doc = applyOps(emptyProject(), [
  Op.parse({
    type: "asset.add",
    asset: {
      ...{ id: "ast_talk", kind: "video", name: "talk", durationMs: 20_000 },
      ...{ width: 1920, height: 1080, hasAudio: true },
    },
  }),
  Op.parse({
    type: "clip.add",
    trackId: "trk_main",
    clip: {
      ...{ type: "video", id: "clip_talk01", assetId: "ast_talk" },
      ...{ startMs: 0, durationMs: 20_000 },
    },
  }),
]);

/** A waveform that is this loud where the voice really is, and nearly quiet elsewhere. */
function waveform(voice: [from: number, to: number][], loud = 200) {
  const peaks = new Uint8Array(2000).fill(Math.round(loud * 0.03));
  for (const [from, to] of voice) peaks.fill(loud, from * 100, to * 100);
  return new Map([["ast_talk", peaks]]);
}
const seconds = (takes: { startMs: number; endMs: number }[]) =>
  takes.map((t) => [t.startMs / 1000, t.endMs / 1000]);

test("a pause goes, and a word that rings on past its time in the transcript stays whole", () => {
  const words = say("We@1-1.2 tried.@1.3-1.6 It@4-4.2 worked.@4.3-4.7");
  // The transcript ends "tried" 0.25 s early and starts "It" 0.1 s late.
  for (const loud of [200, 40]) {
    const heard = waveform(
      [
        [1, 1.85],
        [3.9, 4.8],
      ],
      loud,
    );
    const takes = findTakes(doc, words, [[0, 20_000]], heard);
    expect(seconds(takes)).toEqual([
      [0.93, 2.01],
      [3.83, 5.2],
    ]);
  }
});

test("the silent moment inside a word is not its end", () => {
  const words = say("One@1-1.3 effect.@1.4-1.8 Two@3-3.4");
  const heard = waveform([
    [1, 1.75],
    [1.81, 1.95],
    [3, 3.4],
  ]);
  expect(findTakes(doc, words, [[0, 20_000]], heard)[0]!.endMs).toBe(2110);
});

test("the parts are heard in the order that was asked for, each word once", () => {
  const words = say(
    "Hello.@1-1.4 This@3-3.2 broke@3.3-3.6 everything.@3.7-4.2 So@6-6.2 listen.@6.3-6.8",
  );
  const takes = findTakes(
    doc,
    words,
    [
      [2900, 4300],
      [900, 7000],
    ],
    new Map(),
  );
  expect(
    takes.map((t) =>
      words
        .filter((w) => w.startMs >= t.startMs && w.endMs <= t.endMs)
        .map((w) => w.text)
        .join(" "),
    ),
  ).toEqual(["This broke everything.", "Hello.", "So listen."]);
  const gaps = between(takes, 20_000);
  const kept = takes.reduce((sum, t) => sum + t.endMs - t.startMs, 0);
  expect(gaps.reduce((sum, [from, to]) => sum - (to - from), 20_000)).toBe(kept);
  const [first, second, third] = afterCut(takes);
  expect(second![0]).toBe(0);
  expect(first![0]).toBe(second![1]);
  expect(third).toEqual([first![1], kept]);
});

test("a first try goes when the sentence is said again, and stays when the second one was not chosen", () => {
  const words = say(
    "What@1-1.2 it@1.3-1.4 does@1.5-1.8 is@1.9-2 take@2.1-2.4 What@4-4.2 it@4.3-4.4 does@4.5-4.8 is@4.9-5 take@5.1-5.4 pictures.@5.5-6",
  );
  expect(findTakes(doc, words, [[0, 20_000]], new Map())).toHaveLength(1);
  expect(findTakes(doc, words, [[0, 20_000]], new Map())[0]!.startMs).toBeGreaterThan(2400);
  expect(findTakes(doc, words, [[0, 3000]], new Map())[0]!.startMs).toBeLessThanOrEqual(1000);
});

test("um goes, and two words that run into each other are cut at the quietest place", () => {
  const words = say("It@1-1.2 is@1.3-1.5 um@1.6-2.1 easy.@2.2-2.7 Next@2.75-3 one@3.1-3.4");
  const takes = findTakes(doc, words, [[0, 2720]], new Map());
  expect(takes).toHaveLength(2);
  const heard = waveform([[1, 3.4]]);
  heard.get("ast_talk")!.fill(90, 272, 275);
  expect(findTakes(doc, words, [[2150, 2720]], heard)[0]!.endMs).toBeGreaterThanOrEqual(2710);
  expect(findTakes(doc, words, [[2150, 2720]], heard)[0]!.endMs).toBeLessThanOrEqual(2750);
});
