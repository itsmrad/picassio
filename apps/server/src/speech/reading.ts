import type { TranscriptWord } from "@picassio/core";

/** How a written text is said. */
export interface Reading {
  /** The words for the voice to say, such as "forty-two cupcakes". */
  said: string;
  /** Each word as it is written, such as "42", and how many of the said words belong to it. */
  written: { text: string; words: number }[];
}

export const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

/**
 * shortcut: everything is said as it is written, so the model reads "₹1,499", dates, and short forms in
 * its own way. Replace the inside when there is a function that writes them out in words: whoever
 * calls this needs no change, because captions get the times of the written words.
 */
export const readingOf = (text: string): Reading => ({
  said: text,
  written: wordsOf(text).map((word) => ({ text: word, words: 1 })),
});

/** The written words with the times at which they were said. */
export function timesOfWritten(said: TranscriptWord[], { written }: Reading): TranscriptWord[] {
  let at = 0;
  let end = 0;
  return written.map(({ text, words }) => {
    const mine = said.slice(at, at + words);
    at += words;
    // One that is not said stands where the one before it ended.
    const startMs = mine[0]?.startMs ?? end;
    end = mine.at(-1)?.endMs ?? end;
    return { text, startMs, endMs: end };
  });
}
