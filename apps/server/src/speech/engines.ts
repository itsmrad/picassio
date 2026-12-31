import type { WantedFile } from "./fetch-files.ts";
import { EAR_FILE } from "./letters.ts";
import { PHONON } from "./phonon.ts";
import type { Voice } from "./voices.ts";

/** Says a text in a voice, as numbers from -1 to 1. Another `seed` says it in another way. */
export type Say = (
  text: string,
  voice: string,
  seed: number,
) => Promise<{ samples: Float32Array; rate: number }>;

/**
 * What is different from one free voice engine to the next. It only speaks: `voice-child.ts` listens to
 * it, and `free-voice.ts` finds the times of the words, repeats a slip, and finishes the sound.
 */
export interface VoiceEngine {
  /** For people. */
  label: string;
  note: string;
  /** The first is the usual one. */
  voices: Voice[];
  /** shortcut: English only, because the model that listens knows no other language. */
  languages: string[];
  /** What it needs for this voice. Downloaded once, to a folder of its own. */
  files(voice: string): WantedFile[];
  /**
   * Gets it ready, with that folder. Runs in a process of its own, so load what speaks in here, with
   * `await import()`. Node runs it without a build: import types with `import type`.
   */
  load(folder: string): Promise<Say>;
  /** The most it may take, together with the model that listens. */
  memoryGb: number;
  /** Between two parts of a longer text. */
  pauseMs: number;
  /** Said before a line of fewer words than this, and cut off again. */
  lead?: { under: number; text: string };
}

/** Another engine is one file such as `phonon.ts`, and one entry here. The first is the usual one. */
export const ENGINES: Record<string, VoiceEngine> = { phonon: PHONON };

/** What is needed to speak in this voice: the model that listens is the same for all. */
export const filesFor = (engine: string, voice: string): WantedFile[] => [
  EAR_FILE,
  ...ENGINES[engine]!.files(voice).map((file) => ({ ...file, path: `${engine}/${file.path}` })),
];
