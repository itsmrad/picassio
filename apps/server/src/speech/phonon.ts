import type { TranscriptWord } from "@picassio/core";
import type { WantedFile } from "./fetch-files.ts";
import { voiceFile } from "./free-voices.ts";
import { wordsFromLetters } from "./letters.ts";
import type { Said } from "./voice-child.ts";

/** What differs from one voice model on this machine to the next. */
export interface VoiceModel {
  /** Downloaded once. */
  files(voice: string): WantedFile[];
  /** The program that speaks, and listens to itself. It gets the folder with the files. */
  child: URL;
  /** What was heard, with the time of each word. */
  heard(said: Said): TranscriptWord[];
  languages: string[];
  /** Whether it acts out directions such as [whispers]. Otherwise it never gets them. */
  directions: boolean;
  /** Between two parts of a longer text. */
  pauseMs: number;
  /** Said before a line of fewer words than this, and cut off again. */
  lead?: { under: number; text: string };
}

const HUGGING_FACE = "https://huggingface.co";
const VOICE = `${HUGGING_FACE}/gradium/phonon-31m-en/resolve/a924866d9e6e2ad91fc3c797d3ef28587f021026`;
const EAR = `${HUGGING_FACE}/Xenova/wav2vec2-base-960h/resolve/a19f851b3d42865797e410752b4c570c871e4825`;
/** Fixed, together with the addresses, so that nobody can change what we run. */
const FILES: WantedFile[] = [
  {
    url: `${VOICE}/model.q8.gguf`,
    path: "voice.gguf",
    size: 64_512_352,
    sha256: "a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae",
  },
  {
    url: `${VOICE}/tokenizer.json`,
    path: "tokenizer.json",
    size: 277_967,
    sha256: "691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936",
  },
  {
    url: `${VOICE}/config.json`,
    path: "config.json",
    size: 4634,
    sha256: "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
  },
  {
    url: `${EAR}/onnx/model_int8.onnx`,
    path: "ear.onnx",
    size: 95_286_006,
    sha256: "a4249bb7b7bcbe391be19980922b0523c0907e976a9e5d5aabfadb40fcea5058",
  },
];

/** Phonon (Apache 2.0). It does not tell when it says a word, so a second model listens. */
export const PHONON: VoiceModel = {
  files: (voice) => [...FILES, voiceFile(voice)],
  child: new URL("./voice-child.ts", import.meta.url),
  heard: ({ letters, samples, rate }) => wordsFromLetters(letters, (samples.length / rate) * 1000),
  languages: ["en"],
  directions: false,
  pauseMs: 400,
  // It swallows a word that stands alone. Measured in December 2026 with 10 voices and 5 such lines: of
  // the letters, 60% were heard wrong without a lead, and 3% with it.
  lead: { under: 4, text: "Listen to me now." },
};
