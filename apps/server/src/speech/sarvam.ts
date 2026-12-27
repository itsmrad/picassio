import { callProvider, ProviderError } from "../ai/http.ts";
import type { TranscriptWord } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { guessLanguage, shortCode } from "./elevenlabs.ts";
import { fromBytes, join, lengthMs, type Pcm, splitAtQuiet, toWav } from "./pcm.ts";
import type { Listener, Voicer } from "./types.ts";
import { alignScript, splitText } from "./words.ts";

const BASE = "https://api.sarvam.ai";
const RATE = 24_000;
/** One request listens to at most 30 seconds. */
const LONGEST_SECONDS = 28;
/** Slow speech of this many characters still fits in one listening request. */
const LONGEST_TEXT = 260;
export const SARVAM_LANGUAGES = ["hi", "bn", "gu", "kn", "ml", "mr", "or", "pa", "ta", "te", "en"];

const longCode = (language: string) => (language === "or" ? "od-IN" : `${language}-IN`);

export const sarvamVoice: Voicer = {
  async speak(key, { text, voice, speed, language }) {
    // The voice's own language, unless it speaks two and the text shows which one is meant.
    const own = voice.split("_")[1] ?? "en";
    const spoken = language ?? (own === "enhi" ? guessLanguage(text) : own);
    if (!SARVAM_LANGUAGES.includes(spoken)) {
      throw new AppError(422, "language", "Sarvam does not speak this language.");
    }
    const parts = await inOrder(splitText(text, LONGEST_TEXT), async (part) => {
      const response = await callProvider("sarvam", `${BASE}/text-to-speech`, {
        method: "POST",
        headers: { "api-subscription-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          text: part,
          language_code: longCode(spoken),
          model: "bulbul:v4-flash",
          speaker: voice,
          pace: speed ?? 1,
          speech_sample_rate: RATE,
          output_audio_codec: "linear16",
        }),
      });
      const { audios } = (await response.json()) as { audios: string[] };
      const sound = fromBytes(Buffer.concat(audios.map((a) => Buffer.from(a, "base64"))), RATE);
      // It does not say when each word is spoken, so listen to the result.
      const heard = await hear(key, sound, spoken);
      return { sound, words: alignScript(heard.words, part) };
    });
    return {
      bytes: toWav(join(parts.map((p) => p.sound))),
      mime: "audio/wav",
      language: spoken,
      words: shiftWords(parts),
    };
  },
};

export const sarvamListener: Listener = {
  usdPerMinute: 0.49 / 85,
  model: "saaras:v4",
  async listen(key, sound, { language }) {
    const parts = await inOrder(splitAtQuiet(sound, LONGEST_SECONDS), async (part) => ({
      sound: part,
      ...(await hear(key, part, language)),
    }));
    return {
      language: language ?? parts.find((p) => p.words.length)?.language ?? "en",
      words: shiftWords(parts),
    };
  },
};

async function hear(key: string, sound: Pcm, language?: string) {
  const form = new FormData();
  form.set("model", "saaras:v4");
  form.set("mode", "codemix");
  form.set("timestamp_granularity", "word");
  form.set("language_code", language ? longCode(language) : "unknown");
  form.set("file", new Blob([new Uint8Array(toWav(sound))], { type: "audio/wav" }), "sound.wav");
  const response = await callProvider("sarvam", `${BASE}/speech-to-text`, {
    method: "POST",
    headers: { "api-subscription-key": key },
    body: form,
  });
  const result = (await response.json()) as {
    language_code: string | null;
    words?: { text: string; start: number | null; end: number | null }[];
  };
  let last = 0;
  const words: TranscriptWord[] = (result.words ?? []).map(({ text, start, end }) => {
    const startMs = start === null ? last : Math.round(start * 1000);
    last = Math.max(startMs, end === null ? startMs : Math.round(end * 1000));
    return { text, startMs, endMs: last };
  });
  const code = result.language_code === "od-IN" ? "or" : result.language_code;
  return { language: code ? shortCode(code) : "en", words };
}

/** Moves each part's words to where the part begins in the whole. */
function shiftWords(parts: { sound: Pcm; words: TranscriptWord[] }[]): TranscriptWord[] {
  let offset = 0;
  return parts.flatMap(({ sound, words }) => {
    const from = Math.round(offset);
    offset += lengthMs(sound);
    return words.map((w) => ({ ...w, startMs: w.startMs + from, endMs: w.endMs + from }));
  });
}

/** Works on up to four items at a time and keeps their order. */
async function inOrder<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let paid = false;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
      paid = true;
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
  } catch (error) {
    next = items.length;
    if (error instanceof ProviderError && paid) {
      throw new ProviderError(error.reason, error.message, true);
    }
    throw error;
  }
  return results;
}
