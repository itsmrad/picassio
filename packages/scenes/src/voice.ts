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
export type VoiceFeeling = (typeof VOICE_FEELINGS)[number];

export const VOICE_PACES = ["slow", "fast"] as const;
export type VoicePace = (typeof VOICE_PACES)[number];
/** How many times as fast as usual. */
export const PACE_SPEED: Record<VoicePace, number> = { slow: 0.85, fast: 1.15 };

export interface Delivery {
  feeling?: VoiceFeeling | undefined;
  pace?: VoicePace | undefined;
  /** Silence before it, in seconds. */
  pause?: number | undefined;
}

/** The words with their direction in front, such as "[sad, slow, pause 0.5] He is gone." */
export function directed(text: string, { feeling, pace, pause }: Delivery): string {
  const marks = [feeling, pace, pause && `pause ${pause}`].filter(Boolean).join(", ");
  return marks ? `[${marks}] ${text}` : text;
}
