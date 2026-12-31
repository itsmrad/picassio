import type { TranscriptWord } from "@picassio/core";
import type { WantedFile } from "./fetch-files.ts";
import { isSaidOtherwise } from "./words.ts";

/** wav2vec 2.0 (Apache 2.0) listens to every free voice, because few engines tell when they say a word. */
export const EAR_FILE: WantedFile = {
  url: "https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/a19f851b3d42865797e410752b4c570c871e4825/onnx/model_int8.onnx",
  path: "ear.onnx",
  size: 95_286_006,
  sha256: "a4249bb7b7bcbe391be19980922b0523c0907e976a9e5d5aabfadb40fcea5058",
};

/** What the listening model can write, by number. 0 is "nothing new", and "|" is between words. */
const LETTERS = "....|ETAONIHSRDLUMWCFGYPBVK'XJQZ";
const SPACE = 4;

/** Puts words together from the likeliest letter of each moment. */
export function wordsFromLetters(best: ArrayLike<number>, lengthMs: number): TranscriptWord[] {
  const step = lengthMs / best.length;
  const words: TranscriptWord[] = [];
  let open: TranscriptWord | null = null;
  let last = 0;
  for (let i = 0; i < best.length; i++) {
    const letter = best[i]!;
    if (letter === SPACE) open = null;
    else if (letter > SPACE) {
      if (!open) {
        open = { text: "", startMs: Math.round(i * step), endMs: 0 };
        words.push(open);
      }
      // The same letter for longer is still one letter.
      if (letter !== last) open.text += LETTERS[letter];
      open.endMs = Math.round((i + 1) * step);
    }
    last = letter;
  }
  return words;
}

const only = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

/**
 * How much of a text was said wrong, from 0 to 1, as far as another model can hear it. Words that
 * are said otherwise than written are left out: "42" is said as "forty-two".
 */
export function misheard(heard: TranscriptWord[], text: string): number {
  const words = text.split(/\s+/);
  const spelled = words.filter((word) => !isSaidOtherwise(word));
  const wanted = only(spelled.join(""));
  const said = only(heard.map((word) => word.text).join(""));
  if (!wanted) return said ? 0 : 1;
  // What was said instead of those is not wrong.
  const extra = spelled.length < words.length ? 0 : 1;
  let row = Array.from({ length: said.length + 1 }, (_, j) => j * extra);
  for (const [i, letter] of [...wanted].entries()) {
    const next = [i + 1];
    for (let j = 1; j <= said.length; j++) {
      const change = said[j - 1] === letter ? 0 : 1;
      next.push(Math.min(row[j - 1]! + change, row[j]! + 1, next[j - 1]! + extra));
    }
    row = next;
  }
  return Math.min(1, row.at(-1)! / wanted.length);
}
