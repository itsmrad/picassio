import type { Effect } from "../schema.ts";

export interface PlannedEffect extends Omit<Effect, "on"> {
  for: number;
}

/** Words need time to be read. What belongs to a feeling lasts as long as the shot. */
const SECONDS: Partial<Record<Effect["show"], number>> = {
  ...{ word: 0.9, sign: 1.5, bulb: 1.2, sweat: 1.4 },
  ...{ earth: 1, splash: 1, smoke: 1.8, sparks: 0.7 },
};

/** `timeOf` answers when a word is spoken, and `known` are the names of what is there. */
export function planEffects(
  effects: Effect[],
  {
    seconds,
    known,
    timeOf,
  }: {
    seconds: number;
    known: Set<string>;
    timeOf: (what: string, when: Pick<Effect, "at" | "on">) => number;
  },
  say: (problem: string) => void,
): PlannedEffect[] {
  return effects.map(({ on, ...effect }) => {
    const { show, text, to } = effect;
    const at = timeOf(show, { at: effect.at, on });
    if ((show === "word" || show === "sign") && !text) say(`the ${show} needs "text".`);
    if (typeof to === "string" && !known.has(to)) say(`${show} on "${to}": it is not there.`);
    if (at >= seconds) say(`${show} comes at ${at}s, when the shot is over.`);
    return { ...effect, at, for: Math.min(effect.for ?? SECONDS[show] ?? 99, seconds - at) };
  });
}

/** When a word of a line is spoken, shared out by the letters. */
export function wordTime(
  lines: { text: string; at: number; seconds: number }[],
  { at, on }: Pick<Effect, "at" | "on">,
): number | undefined {
  if (on === undefined) return at;
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const wanted = plain(on.split(/\s+/)[0]!);
  for (const line of lines) {
    const words = line.text.split(/\s+/).map((w) => plain(w));
    const i = words.indexOf(wanted);
    if (i < 0) continue;
    const letters = (list: string[]) => list.reduce((sum, w) => sum + w.length + 2, 0);
    const from = (letters(words.slice(0, i)) / letters(words)) * line.seconds;
    return Math.round((line.at + from + at) * 1000) / 1000;
  }
  return undefined;
}
