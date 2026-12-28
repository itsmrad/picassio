import type { TranscriptWord } from "@picassio/core";
import { describe, expect, it } from "vitest";
import { chooseHighlights, sentences } from "../src/smart/highlights.ts";

/** Each word takes 300 ms and is followed by 100 ms of quiet. A sentence is followed by 700 ms. */
function said(text: string): TranscriptWord[] {
  let at = 1000;
  return text.split(" ").map((word) => {
    const startMs = at;
    at += /[.?!]$/.test(word) ? 1000 : 400;
    return { text: word, startMs, endMs: startMs + 300 };
  });
}
const sentence = (first: string, words = 29) => `${first} ${"word ".repeat(words - 1)}end.`;
const words = said(
  [
    "So um nobody tells you this",
    sentence("part", 24),
    ...[1, 2, 3, 4].map((n) => sentence(`Sentence${n}`)),
  ].join(" "),
);
const lines = sentences(words);
const total = words.at(-1)!.endMs + 2000;
const pick = (firstLine: number, lastLine: number, more = {}) => ({
  firstLine,
  lastLine,
  firstWords: "",
  title: "A title",
  reason: "It is good.",
  score: 50,
  ...more,
});

describe("choosing highlights", () => {
  it("starts on the strong words, not at the start of the line", () => {
    const [clip] = chooseHighlights(lines, [pick(0, 0, { firstWords: "Nobody tells you" })], total);
    const nobody = words[2]!;
    expect(clip!.opening).toMatch(/^nobody tells you this part/);
    expect(clip!.startMs).toBeGreaterThanOrEqual(words[1]!.endMs);
    expect(clip!.startMs).toBeLessThan(nobody.startMs);
  });

  it("ends after the last word and before the next one", () => {
    const [clip] = chooseHighlights(lines, [pick(1, 1)], total);
    const last = lines[1]!.endMs;
    expect(clip!.endMs).toBeGreaterThan(last + 200);
    expect(clip!.endMs).toBeLessThanOrEqual(lines[2]!.startMs);
  });

  it("moves a cut to the quiet beside it when the words are timed a little wrong", () => {
    // The sound of the word before runs 60 ms past its written end.
    const start = lines[1]!.startMs;
    const peaks = new Uint8Array(total / 10).fill(200);
    peaks.fill(0, (start - 40) / 10, start / 10);
    const [clip] = chooseHighlights(lines, [pick(1, 1)], total, peaks);
    expect(clip!.startMs).toBeGreaterThanOrEqual(start - 40);
    expect(clip!.startMs).toBeLessThanOrEqual(start);
  });

  it("never moves a cut into the word before", () => {
    // Quiet only in the middle of "um", which is said right before the first word.
    const um = words[1]!;
    const peaks = new Uint8Array(total / 10).fill(200);
    peaks.fill(0, um.startMs / 10, um.startMs / 10 + 14);
    const picked = [pick(0, 0, { firstWords: "Nobody tells you" })];
    const [clip] = chooseHighlights(lines, picked, total, peaks);
    expect(clip!.startMs).toBeGreaterThanOrEqual((um.startMs + um.endMs) / 2);
  });

  it("keeps the better of two that overlap, and drops impossible ones", () => {
    const clips = chooseHighlights(
      lines,
      [
        pick(1, 2, { score: 60 }),
        pick(2, 3, { score: 90, title: "Better" }),
        pick(4, 3),
        pick(4, 99),
        pick(1.5, 2),
      ],
      total,
    );
    expect(clips.map((c) => c.title)).toEqual(["Better"]);
  });

  it("splits at pauses when a transcript has no punctuation", () => {
    const plain = said("one two. three four. five six.").map((w) => ({
      ...w,
      text: w.text.replace(".", ""),
    }));
    expect(sentences(plain).map((l) => l.text)).toEqual(["one two", "three four", "five six"]);
  });
});
