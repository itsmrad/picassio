/*
 * A text to be spoken can say how: "[sad, slow, pause 0.5] He never came back. [happy] Until today."
 * One set of words for every voice service. Each service gets what it understands and nothing else, so
 * that no direction is read aloud. Checked against their documents on 2026-12-28.
 */

/** What a voice can be asked to feel. Each voice service gets it in its own words, or not at all. */
export const VOICE_FEELINGS = [
  "calm",
  "warm",
  "happy",
  "excited",
  "laughing",
  "curious",
  "surprised",
  "sad",
  "scared",
  "angry",
  "whisper",
] as const;
type VoiceFeeling = (typeof VOICE_FEELINGS)[number];

export const VOICE_PACES = ["slow", "fast"] as const;
type VoicePace = (typeof VOICE_PACES)[number];
/** How many times as fast as usual. */
export const PACE_SPEED: Record<VoicePace, number> = { slow: 0.85, fast: 1.15 };

interface Delivery {
  feeling?: VoiceFeeling | undefined;
  pace?: VoicePace | undefined;
  /** Silence before it, in seconds. */
  pause?: number | undefined;
}

/** What is said in one way. */
export interface DirectedLine extends Delivery {
  text: string;
}

const BRACKETS = /\[([^\][]*)\]/g;
const USUAL_PAUSE = 0.5;
/** In seconds. A longer silence is a matter of the timeline. */
const LONGEST_PAUSE = 3;

const isFeeling = (word: string): word is VoiceFeeling => VOICE_FEELINGS.includes(word as never);
const isPace = (word: string): word is VoicePace => VOICE_PACES.includes(word as never);

/** What a direction asks for, and the words of it that we do not know. */
function read(direction: string): { asked: Delivery; unknown: string[] } {
  const found: Delivery = {};
  const unknown: string[] = [];
  for (const part of direction.split(",").map((one) => one.trim().toLowerCase())) {
    const pause = part.match(/^pause(?: (\d+(?:\.\d+)?) ?s?)?$/);
    if (isFeeling(part)) found.feeling = part;
    else if (isPace(part)) found.pace = part;
    else if (pause) found.pause = Math.min(LONGEST_PAUSE, Number(pause[1] ?? USUAL_PAUSE));
    else unknown.push(part);
  }
  return { asked: found, unknown };
}

/** A text without any direction. */
export const withoutDirections = (text: string) => text.replace(BRACKETS, " ").trim();
export const wordsHeard = (text: string) => withoutDirections(text).split(/\s+/).filter(Boolean);

/**
 * A text in the parts that are said in one way each. A direction in other words than ours, such as
 * [strong French accent], stays in the text: one service reads those, and the others drop them.
 */
export function directedLines(text: string): DirectedLine[] {
  const lines: DirectedLine[] = [{ text: "" }];
  let from = 0;
  const add = (words: string) => {
    lines.at(-1)!.text += words;
  };
  for (const { 0: mark, 1: direction, index } of text.matchAll(BRACKETS)) {
    const { asked, unknown } = read(direction!);
    if (!Object.keys(asked).length) continue;
    add(text.slice(from, index));
    from = index + mark.length;
    // Two directions in a row belong together.
    if (wordsHeard(lines.at(-1)!.text).length) lines.push({ text: "", ...asked });
    else Object.assign(lines.at(-1)!, asked);
    if (unknown.length) add(`[${unknown.join(", ")}]`);
  }
  add(text.slice(from));
  return lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => wordsHeard(line.text).length);
}

// ElevenLabs ------------------------------------------------------------------------------------

/**
 * Eleven v4 acts on words in brackets, and advises to describe the voice, because a bare word can come
 * out as a sound effect.
 */
const ELEVEN_FEELINGS: Record<VoiceFeeling, string> = {
  calm: "calm, steady voice",
  warm: "warm, gentle voice",
  happy: "happy",
  excited: "excited",
  laughing: "laughing",
  curious: "curious",
  surprised: "surprised",
  sad: "sad",
  scared: "scared, trembling voice",
  angry: "angry",
  whisper: "whispering",
};
const ELEVEN_PACES: Record<VoicePace, string> = { slow: "slow, measured pace", fast: "quick pace" };
/** Nearer to 1 than this, a speed is not worth a direction. */
const NOTICED = 0.1;

const paceOf = (speed: number): VoicePace | undefined =>
  speed <= 1 - NOTICED ? "slow" : speed >= 1 + NOTICED ? "fast" : undefined;

/** v4 has no number for the speed and no tag for a pause, so the pace is asked for in words. */
export const forEleven = (text: string, speed = 1): string =>
  directedLines(text)
    .map((line) => {
      const pace = line.pace ?? paceOf(speed);
      const asked = [line.feeling && ELEVEN_FEELINGS[line.feeling], pace && ELEVEN_PACES[pace]];
      const tag = asked.filter(Boolean).join(", ");
      return tag ? `[${tag}] ${line.text}` : line.text;
    })
    .join(" ");

// Sarvam ----------------------------------------------------------------------------------------

/**
 * Bulbul has no feelings, only numbers: `temperature` is how expressive it is, 0.6 when nobody says, and
 * more than this brings noises. Pitch could change too, but then one person sounds like two. It cannot
 * whisper or laugh. How a voice feels as a whole is chosen with the voice, such as "suspense".
 */
const SARVAM_FEELINGS: Partial<Record<VoiceFeeling, { temperature: number; speed: number }>> = {
  calm: { temperature: 0.4, speed: 0.95 },
  happy: { temperature: 0.75, speed: 1.03 },
  excited: { temperature: 0.8, speed: 1.08 },
  surprised: { temperature: 0.8, speed: 1 },
  sad: { temperature: 0.7, speed: 0.9 },
  scared: { temperature: 0.8, speed: 1.05 },
  angry: { temperature: 0.8, speed: 1.05 },
};

export const forSarvam = (text: string, speed = 1) =>
  directedLines(text).map((line) => {
    const feeling = line.feeling && SARVAM_FEELINGS[line.feeling];
    const pace = speed * (line.pace ? PACE_SPEED[line.pace] : 1) * (feeling?.speed ?? 1);
    return {
      text: withoutDirections(line.text),
      // It takes half to twice as fast. Beyond these it is hard to follow.
      pace: Math.round(Math.min(1.4, Math.max(0.6, pace)) * 100) / 100,
      ...(feeling && { temperature: feeling.temperature }),
    };
  });
