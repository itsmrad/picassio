import { expect, it } from "vitest";
import { captionCues } from "../src/index.ts";

const word = (text: string, startMs: number, endMs: number) => ({
  text,
  startMs,
  endMs,
  clipId: "clip",
  clipEndMs: 60_000,
});

it("keeps every letter of a sentence that came as one word", () => {
  for (const sentence of ["今天我们学习剪辑".repeat(21), "a".repeat(168), "👩‍💻".repeat(40)]) {
    const [cue, ...others] = captionCues([word(sentence, 1000, 11_000)], 5);
    expect(others).toEqual([]);
    const { words, startMs } = cue!;
    expect(words.map((w) => w.text).join("")).toBe(sentence);
    expect(words.every((w) => w.text.length <= 80)).toBe(true);
    // One after another, from the start of the word to its end.
    expect(startMs + words[0]!.startMs).toBe(1000);
    expect(startMs + words.at(-1)!.endMs).toBe(11_000);
    words.slice(1).forEach((w, i) => {
      expect(w.startMs).toBe(words[i]!.endMs);
    });
  }
});

it("starts a new cue after a sentence, in any script", () => {
  const cues = captionCues(
    [word("学会了。", 0, 500), word("很快！", 500, 900), word("好", 900, 1200)],
    5,
  );
  expect(cues.map((c) => c.words[0]!.text)).toEqual(["学会了。", "很快！", "好"]);
});

it("keeps the words of two people apart when they talk at once", () => {
  const says = (trackId: string, text: string, from: number) =>
    text.split(" ").map((said, i) => ({
      ...word(said, from + i * 300, from + i * 300 + 300),
      trackId,
    }));
  const cuesOf = (...said: ReturnType<typeof says>[]) =>
    captionCues(
      said.flat().sort((a, b) => a.startMs - b.startMs),
      5,
    ).map((c) => c.words.map((w) => w.text).join(" "));
  const ana = says("ana", "I think we should", 0);
  // Over before Ana is: there is no time to show it alone.
  expect(cuesOf(ana, says("ben", "no way", 400))).toEqual(["I think we should no way"]);
  expect(cuesOf(ana, says("ben", "no way at all", 400))).toEqual([
    "I think we should",
    "no way at all",
  ]);
});

it("puts a small word with what comes after it, not at the end of a caption", () => {
  const said = "high resolution images of the full disk and it is new".split(" ");
  const cues = captionCues(
    said.map((text, i) => word(text, i * 300, i * 300 + 280)),
    3,
  );
  expect(cues.map((cue) => cue.words.map((w) => w.text).join(" "))).toEqual([
    "high resolution images",
    "of the full",
    "disk and it",
    "is new",
  ]);
});
