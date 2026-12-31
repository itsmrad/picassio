import type { TranscriptWord } from "@picassio/core";
import { callProvider, ProviderError } from "../ai/http.ts";
import { AppError } from "../errors.ts";
import { forSarvam } from "./directions.ts";
import { guessLanguage, shortCode } from "./elevenlabs.ts";
import { findParts, fromBytes, join, lengthMs, type Pcm, readPart, toWav } from "./pcm.ts";
import { USD_PER_RUPEE } from "./rupees.ts";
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
    const guess = own === "enhi" ? guessLanguage(text) : own;
    const spoken = language ?? (guess === "und" ? "en" : guess);
    if (!SARVAM_LANGUAGES.includes(spoken)) {
      throw new AppError(422, "language", "Sarvam does not speak this language.");
    }
    const wanted = forSarvam(text, speed).flatMap(({ text: line, ...how }) =>
      splitText(line, LONGEST_TEXT).map((part) => ({ part, how })),
    );
    const parts = await inOrder(wanted, async ({ part, how }, charged) => {
      const response = await callProvider("sarvam", `${BASE}/text-to-speech`, {
        method: "POST",
        headers: { "api-subscription-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          text: part,
          language_code: longCode(spoken),
          model: "bulbul:v4-flash",
          speaker: voice,
          ...how,
          speech_sample_rate: RATE,
          output_audio_codec: "linear16",
        }),
      });
      charged();
      const { audios, request_id } = (await response.json()) as {
        audios: string[];
        request_id?: string | null;
      };
      const sound = fromBytes(Buffer.concat(audios.map((a) => Buffer.from(a, "base64"))), RATE);
      // It does not say when each word is spoken, so listen to the result.
      const heard = await hear(key, sound, spoken);
      const words = alignScript(heard.words, part);
      return { sound, ms: lengthMs(sound), words, id: request_id };
    });
    return {
      bytes: toWav(join(parts.map((p) => p.sound))),
      mime: "audio/wav",
      requestId: parts.flatMap(({ id }) => id ?? []).join(" ") || undefined,
      language: spoken,
      words: shiftWords(parts),
    };
  },
};

export const sarvamListener: Listener = {
  usdPerMinute: 0.49 * USD_PER_RUPEE,
  model: "saaras:v4",
  async listen(key, sound, { language }) {
    const parts = await inOrder(await findParts(sound, LONGEST_SECONDS), async ({ start, end }) => {
      const part = await readPart(sound, start, end);
      return { ms: lengthMs(part), ...(await hear(key, part, language)) };
    });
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
function shiftWords(parts: { ms: number; words: TranscriptWord[] }[]): TranscriptWord[] {
  let offset = 0;
  return parts.flatMap(({ ms, words }) => {
    const from = Math.round(offset);
    offset += ms;
    return words.map((w) => ({ ...w, startMs: w.startMs + from, endMs: w.endMs + from }));
  });
}

/**
 * Works on up to four items at a time and keeps their order. `work` calls `charged` once part of
 * an item is paid for, so that a failure after that is not booked as free.
 */
async function inOrder<T, R>(
  items: T[],
  work: (item: T, charged: () => void) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let paid = false;
  const charged = () => {
    paid = true;
  };
  const worker = async () => {
    try {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]!, charged);
        charged();
      }
    } catch (error) {
      next = items.length;
      throw error;
    }
  };
  // Wait for all of them: one that is still busy when another fails may be paid for too.
  const ends = await Promise.allSettled(Array.from({ length: Math.min(4, items.length) }, worker));
  const errors = ends.flatMap((end) => (end.status === "rejected" ? [end.reason] : []));
  if (!errors.length) return results;
  const [error] = errors;
  const maybeCharged = paid || errors.some((e) => !(e instanceof ProviderError) || e.maybeCharged);
  if (error instanceof ProviderError && maybeCharged) {
    throw new ProviderError(error.reason, error.message, true);
  }
  throw error;
}
