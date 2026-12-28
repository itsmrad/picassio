import { openAsBlob } from "node:fs";
import { callProvider, cutShort, ProviderError } from "../ai/http.ts";
import { AppError } from "../errors.ts";
import { forEleven } from "./directions.ts";
import { type Recording, wavHeader } from "./pcm.ts";
import type { Listener, SpeakInput, Voicer } from "./types.ts";
import { wordsFromCharacters } from "./words.ts";

const BASE = "https://api.elevenlabs.io/v1";
const TIMEOUT_MS = 300_000;
/** Letters of the words before and after. A few sentences set the tone. */
const MOST_AROUND = 500;

export const elevenlabsVoice: Voicer = {
  async speak(key, { text, voice, model, speed, language, before, after }: SpeakInput) {
    const send = (around: object) =>
      callProvider(
        "elevenlabs",
        `${BASE}/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({
            text: forEleven(text, speed),
            model_id: model,
            ...(language && { language_code: language }),
            ...around,
          }),
          timeoutMs: TIMEOUT_MS,
        },
      );
    const around = {
      ...(before && { previous_text: before.slice(-MOST_AROUND) }),
      ...(after && { next_text: after.slice(0, MOST_AROUND) }),
    };
    const response = await send(around).catch((error) => {
      // An earlier model refused these two fields. A line without them is better than no line.
      const isRefused = error instanceof ProviderError && error.reason === "invalid";
      if (!isRefused || !(before || after)) throw error;
      return send({});
    });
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
      requestId: response.headers.get("request-id") ?? undefined,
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

/**
 * Whether ElevenLabs says that a voice is a copy of the key's owner, and that they have proved it.
 * Quick clones need only a tick in a box, and shared voices belong to others, so both are refused.
 * Fields as in https://elevenlabs.io/docs/api-reference/voices/get, read on 2026-12-28.
 */
export async function isVerifiedOwnVoice(key: string, voice: string): Promise<boolean> {
  try {
    const response = await callProvider(
      "elevenlabs",
      `${BASE}/voices/${encodeURIComponent(voice)}`,
      { headers: { "xi-api-key": key }, timeoutMs: 15_000 },
    );
    const about = (await cutShort(response).json()) as {
      voice_id?: string;
      is_owner?: boolean | null;
      category?: string;
      voice_verification?: { is_verified: boolean } | null;
    };
    return (
      about.voice_id === voice &&
      about.is_owner === true &&
      about.category === "professional" &&
      about.voice_verification?.is_verified === true
    );
  } catch (error) {
    // It has no such voice.
    if (error instanceof ProviderError && error.reason === "invalid") return false;
    if (error instanceof AppError) throw error;
    throw new AppError(502, "unavailable", "This voice could not be checked. Try again.");
  }
}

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
/** From the letters alone. Many languages share the Latin ones, so those are "und": undetermined. */
export const guessLanguage = (text: string) =>
  SCRIPTS.find(([script]) => script.test(text))?.[1] ?? "und";
