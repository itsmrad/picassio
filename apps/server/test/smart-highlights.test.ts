import type { TranscriptWord } from "@picassio/core";
import { describe, expect, it } from "vitest";
import type { Asset } from "../src/assets/service.ts";
import type { Services } from "../src/services.ts";
import {
  chooseHighlights,
  mended,
  parts,
  problemsWith,
  sentences,
  Wishes,
} from "../src/smart/highlights.ts";
import { highlightsFrom } from "../src/smart/own-picks.ts";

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
const even = (n: number) => ({ hook: n, flow: n, value: n, share: n });
const pick = (firstLine: number, lastLine: number, more = {}) => ({
  firstLine,
  lastLine,
  firstWords: "",
  title: "A title",
  reason: "It is good.",
  scores: even(50),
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
        pick(1, 2, { scores: even(60) }),
        pick(2, 3, { scores: even(90), title: "Better" }),
        pick(4, 3),
        pick(4, 99),
        pick(1.5, 2),
      ],
      total,
    );
    expect(clips.map((c) => c.title)).toEqual(["Better"]);
  });

  it("works out the score from its four sides, of which the opening counts most", () => {
    const scores = { hook: 90, flow: 50, value: 50, share: 50 };
    const [first, second] = chooseHighlights(
      lines,
      [pick(1, 1, { scores: { ...even(50), value: 90 } }), pick(3, 3, { scores })],
      total,
    );
    expect(first).toMatchObject({ score: 64, scores });
    expect(second!.score).toBe(60);
  });

  it("keeps to the length and the number that were asked for", () => {
    // Each line takes about 12 seconds.
    const picks = [pick(1, 1), pick(2, 2), pick(4, 4)];
    const asked = (wishes: object) =>
      chooseHighlights(lines, picks, total, undefined, Wishes.parse(wishes)).length;
    expect(asked({})).toBe(3);
    expect(asked({ length: "short" })).toBe(3);
    expect(asked({ length: "medium" })).toBe(0);
    expect(asked({ count: 2 })).toBe(2);
  });

  it("splits at pauses when a transcript has no punctuation", () => {
    const plain = said("one two. three four. five six.").map((w) => ({
      ...w,
      text: w.text.replace(".", ""),
    }));
    expect(sentences(plain).map((l) => l.text)).toEqual(["one two", "three four", "five six"]);
  });

  it("cuts out lines in between, and counts the length without them", () => {
    const wishes = Wishes.parse({ length: "short" });
    const wandering = pick(1, 3, { firstWords: "Sentence1" });
    expect(problemsWith(wandering, lines, wishes)[0]).toContain("Make it 15 to 28 seconds long");
    const tight = { ...wandering, leaveOut: [2] };
    expect(problemsWith(tight, lines, wishes)).toEqual([]);
    const [clip] = chooseHighlights(lines, [tight], total, undefined, wishes);
    const [gone] = clip!.without!;
    expect(gone!.startMs).toBeGreaterThan(lines[1]!.endMs);
    expect(gone!.endMs).toBeLessThan(lines[3]!.startMs);
    expect(clip!.endMs).toBeGreaterThan(lines[3]!.endMs);
    expect(problemsWith({ ...wandering, leaveOut: [1] }, lines, wishes)[0]).toContain(
      "its own first",
    );
  });

  it("counts the length without the pauses that will go", () => {
    // Twelve words in 23 seconds, and nearly all of it is silence.
    const slow = Array.from({ length: 12 }, (_, i) => ({
      ...{ text: i === 11 ? "end." : `word${i}`, startMs: i * 2000, endMs: i * 2000 + 300 },
    }));
    const [line] = sentences(slow);
    const wishes = Wishes.parse({ length: "short" });
    const slowPick = pick(0, 0, { firstWords: "word0" });
    expect(problemsWith(slowPick, [line!], wishes)[0]).toContain("is 7 seconds long");
    expect(chooseHighlights([line!], [slowPick], 60_000, undefined, wishes)).toEqual([]);
    // Loud pauses stay, so they count.
    const loud = new Uint8Array(6000).fill(200);
    expect(chooseHighlights([line!], [slowPick], 60_000, loud, wishes)).toHaveLength(1);
  });

  it("splits a talk by how much a model has to read, not by letters", () => {
    const hindi = Array.from({ length: 40 }, () => sentences(said("नमस्ते दुनिया।"))[0]!);
    const letters = parts(hindi, 1000);
    const bytes = parts(hindi, 1000, Buffer.byteLength);
    expect(bytes.length).toBeGreaterThan(letters.length);
    expect(bytes.every((part) => Buffer.byteLength(part) <= 1000)).toBe(true);
    expect(bytes.join("")).toBe(letters.join(""));
  });

  it("takes the best of more good picks than anybody needs", async () => {
    const words = said(Array.from({ length: 10 }, (_, n) => sentence(`Line${n}`)).join(" "));
    const durationMs = words.at(-1)!.endMs + 1000;
    const video = { kind: "video", status: "ready", durationMs, files: {} };
    const asset = { ...video, transcript: { language: "en", words } } as unknown as Asset;
    const picks = words
      .filter(({ text }) => text.startsWith("Line"))
      .map(({ text }, n) => pick(n, n, { firstWords: text, title: text, scores: even(n * 10) }));
    const { signal } = new AbortController();
    const wishes = Wishes.parse({});
    const found = await highlightsFrom({} as Services, asset, wishes, picks, signal);
    expect(found.map(({ title }) => title)).toEqual(
      [9, 8, 7, 6, 5, 4, 3, 2].map((n) => `Line${n}`),
    );
  });

  it("puts right what was misheard, in the time of the words it replaces", () => {
    const heard = said("leave low -orth orbit. Then Jud spoke. Jud left.");
    const right = mended(heard, [
      { heard: "low -orth orbit", write: "low Earth orbit" },
      { heard: "Jud", write: "Judd" },
      { heard: "never said", write: "nothing" },
    ]);
    expect(right.map((w) => w.text).join(" ")).toBe(
      "leave low Earth orbit. Then Judd spoke. Judd left.",
    );
    expect(right[1]!.startMs).toBe(heard[1]!.startMs);
    expect(right[3]!.endMs).toBe(heard[3]!.endMs);
    const joined = mended(said("we re -plan now."), [{ heard: "re -plan", write: "replan" }]);
    expect(joined.map((w) => w.text)).toEqual(["we", "replan", "now."]);
  });
});
