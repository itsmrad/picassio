import { openAsBlob } from "node:fs";
import { callProvider } from "../ai/http.ts";
import { type Recording, wavHeader } from "./pcm.ts";
import type { Listener, SpeakInput, Voicer } from "./types.ts";
import { wordsFromCharacters } from "./words.ts";

const BASE = "https://api.elevenlabs.io/v1";
const TIMEOUT_MS = 300_000;

export const elevenlabsVoice: Voicer = {
  async speak(key, { text, voice, model, speed, language }: SpeakInput) {
    const response = await callProvider(
      "elevenlabs",
      `${BASE}/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: model,
          ...(language && { language_code: language }),
          ...(speed && { voice_settings: { speed } }),
        }),
        timeoutMs: TIMEOUT_MS,
      },
    );
    const { audio_base64, alignment } = (await response.json()) as {
      audio_base64: string;
      alignment: {
        characters: string[];
        character_start_times_seconds: number[];
        character_end_times_seconds: number[];
      } | null;
    };
    return {
      bytes: Buffer.from(audio_base64, "base64"),
      mime: "audio/mpeg",
      language: language ?? guessLanguage(text),
      words: alignment
        ? wordsFromCharacters(
            alignment.characters,
            alignment.character_start_times_seconds,
            alignment.character_end_times_seconds,
          )
        : [],
    };
  },
};

export const elevenlabsListener: Listener = {
  usdPerMinute: 0.2 / 60,
  model: "scribe_v3",
  async listen(key: string, sound: Recording, { language }) {
    const form = new FormData();
    form.set("model_id", this.model);
    form.set("timestamps_granularity", "word");
    form.set("tag_audio_events", "false");
    if (language) form.set("language_code", language);
    // Read from the disk while it is sent.
    const header = new Uint8Array(wavHeader(sound.samples, sound.rate));
    const wav = new Blob([header, await openAsBlob(sound.path)], { type: "audio/wav" });
    form.set("file", wav, "sound.wav");
    const response = await callProvider("elevenlabs", `${BASE}/speech-to-text`, {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
      timeoutMs: 1_800_000,
    });
    const result = (await response.json()) as {
      language_code: string;
      words: { text: string; start: number; end: number; type: string }[];
    };
    return {
      // As it was asked for, so that asking for it again finds it.
      language: language ?? shortCode(result.language_code),
      words: result.words
        .filter((word) => word.type === "word")
        .map((word) => ({
          text: word.text.trim(),
          startMs: Math.round(word.start * 1000),
          endMs: Math.round(word.end * 1000),
        })),
    };
  },
};

/** "hin" and "hi-IN" both become "hi". */
export function shortCode(code: string): string {
  try {
    return new Intl.Locale(code).language;
  } catch {
    return code;
  }
}

const SCRIPTS: [RegExp, string][] = [
  [/\p{Script=Devanagari}/u, "hi"],
  [/\p{Script=Bengali}/u, "bn"],
  [/\p{Script=Gujarati}/u, "gu"],
  [/\p{Script=Kannada}/u, "kn"],
  [/\p{Script=Malayalam}/u, "ml"],
  [/\p{Script=Oriya}/u, "or"],
  [/\p{Script=Gurmukhi}/u, "pa"],
  [/\p{Script=Tamil}/u, "ta"],
  [/\p{Script=Telugu}/u, "te"],
  [/\p{Script=Arabic}/u, "ar"],
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, "ja"],
  [/\p{Script=Hangul}/u, "ko"],
  [/\p{Script=Han}/u, "zh"],
  [/\p{Script=Cyrillic}/u, "ru"],
];
// shortcut: any text in Latin letters counts as English, until captions need to know better.
export const guessLanguage = (text: string) =>
  SCRIPTS.find(([script]) => script.test(text))?.[1] ?? "en";
