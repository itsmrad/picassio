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
