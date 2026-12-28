import { createContext, useContext } from "react";

export interface SaidWord {
  text: string;
  from: number;
  to: number;
}

/** What a shot knows while it is filmed. All times are seconds from its start. */
export interface Shot {
  t: number;
  duration: number;
  width: number;
  height: number;
  /** What the voice says in this shot. */
  words: SaidWord[];
  /** When a word is said, such as `at("snaps")`. */
  at: (word: string) => number;
  /** For what takes steps through time by itself. */
  each: (work: (seconds: number, at: number) => void) => () => void;
}

export const ShotContext = createContext<Shot | null>(null);
export function useShot(): Shot {
  const shot = useContext(ShotContext);
  if (!shot) throw new Error("This works only inside a shot.");
  return shot;
}

const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function whenSaid(words: SaidWord[], word: string): number {
  const found = words.find(({ text }) => plain(text) === plain(word));
  if (found) return found.from;
  throw new Error(
    `The word "${word}" is not said in this shot. Its words are: ${words.map(({ text }) => text).join(" ")}`,
  );
}
