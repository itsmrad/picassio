import type { TranscriptWord } from "@picassio/core";
import type { Recording } from "./pcm.ts";

export interface Transcript {
  /** Two-letter code. */
  language: string;
  words: TranscriptWord[];
}

export interface SpeakInput {
  /** Can hold directions, see `directions.ts`. */
  text: string;
  voice: string;
  model: string;
  language?: string;
  speed?: number;
  /** What the same voice says around it, so that several requests sound like one reading. */
  before?: string;
  after?: string;
}
export interface Spoken extends Transcript {
  bytes: Uint8Array;
  mime: string;
  /** What the provider calls this request, or several with spaces between. */
  requestId?: string;
}

export interface Voicer {
  speak(key: string, input: SpeakInput): Promise<Spoken>;
}
export interface ListenOptions {
  language?: string;
  signal?: AbortSignal;
  /** Tells the person what is going on, and how much of that is done, from 0 to 1. */
  say?: (message: string, done?: number) => void;
}
export interface Listener {
  /** Dollars for a minute of sound. */
  usdPerMinute: number;
  model: string;
  listen(key: string, sound: Recording, options: ListenOptions): Promise<Transcript>;
}
