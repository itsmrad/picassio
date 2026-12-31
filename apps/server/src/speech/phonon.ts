import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { VoiceEngine } from "./engines.ts";
import type { WantedFile } from "./fetch-files.ts";
import { FREE_VOICES, voiceFile } from "./free-voices.ts";

const FROM =
  "https://huggingface.co/gradium/phonon-31m-en/resolve/a924866d9e6e2ad91fc3c797d3ef28587f021026";
/** Fixed, together with the addresses, so that nobody can change what we run. */
const FILES: WantedFile[] = [
  {
    url: `${FROM}/model.q8.gguf`,
    path: "voice.gguf",
    size: 64_512_352,
    sha256: "a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae",
  },
  {
    url: `${FROM}/tokenizer.json`,
    path: "tokenizer.json",
    size: 277_967,
    sha256: "691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936",
  },
  {
    url: `${FROM}/config.json`,
    path: "config.json",
    size: 4634,
    sha256: "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
  },
];

/** How freely it speaks. Lower is flatter, and higher gets more words wrong. */
const TEMPERATURE = 0.7;

/** Phonon (Apache 2.0). */
export const PHONON: VoiceEngine = {
  label: "Free voices",
  note: "Draft voices, spoken on this server in English only. They need no key.",
  voices: FREE_VOICES,
  languages: ["en"],
  files: (voice) => [...FILES, voiceFile(voice)],
  memoryGb: 2,
  pauseMs: 400,
  // It swallows a word that stands alone. Measured in December 2026 with 10 voices and 5 such lines: of
  // the letters, 60% were heard wrong without a lead, and 3% with it.
  lead: { under: 4, text: "Listen to me now." },
  async load(folder) {
    const speech = await import("phonon-tts/raw");
    const read = (file: string) => new Uint8Array(readFileSync(join(folder, file)));
    const program = createRequire(import.meta.url).resolve(
      "phonon-tts/wasm/phonon_tts_simd_bg.wasm",
    );
    await speech.default({ module_or_path: readFileSync(program) });
    const files = [read("voice.gguf"), read("tokenizer.json"), read("config.json")] as const;
    const mouth = await speech.Model.load(...files, "q8", "en", null, null, "cpu");
    const known = new Map<string, number>();
    return async (text, voice, seed) => {
      if (!known.has(voice)) known.set(voice, mouth.add_voice(read(voiceFile(voice).path)));
      mouth.start_generation(known.get(voice)!, text, TEMPERATURE, BigInt(seed));
      const parts: Float32Array[] = [];
      while (mouth.next_chunk() !== undefined) {
        for (;;) {
          const part = await mouth.generation_step();
          if (!part) break;
          parts.push(part.slice());
        }
      }
      const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
      let at = 0;
      for (const part of parts) {
        samples.set(part, at);
        at += part.length;
      }
      return { samples, rate: mouth.sample_rate() };
    };
  },
};
