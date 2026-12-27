import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { TranscriptWord } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { findParts, lengthMs, type Recording, readPart } from "./pcm.ts";
import type { Listener, ListenOptions, Transcript } from "./types.ts";

const MODEL = "onnx-community/whisper-base_timestamped";
/** Fixed, so that nobody can change what we run by changing the model's page. */
const REVISION = "608c49e61301901684bc36cac8f74b95ff6b5a8e";
const FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model.onnx",
  "onnx/decoder_model_merged_q4.onnx",
];
const SIZE = "210 MB";
const THREADS = 4;
/** The model hears 30 seconds at a time. */
const LONGEST_SECONDS = 28;

/**
 * Whisper on this machine: free, needs no key, and the sound stays here. For English only, because
 * this small model gets most Hindi words wrong. The model may be used freely (Apache 2.0).
 */
export function localWhisper(folder: string): Listener {
  let engine: Promise<AutomaticSpeechRecognitionPipeline> | undefined;
  let last: Promise<unknown> = Promise.resolve();

  const listen = async (sound: Recording, { signal, say }: ListenOptions): Promise<Transcript> => {
    engine ??= load(folder, say).catch((error) => {
      // So that the next try downloads it again.
      engine = undefined;
      throw error;
    });
    const hear = await engine;
    say?.("Listening in English");
    const words: TranscriptWord[] = [];
    for (const { start, end } of await findParts(sound, LONGEST_SECONDS)) {
      signal?.throwIfAborted();
      const part = await readPart(sound, start, end);
      // Whisper invents words for silence.
      if (part.samples.every((s) => Math.abs(s) < 100)) continue;
      const samples = Float32Array.from(part.samples, (s) => s / 32_768);
      const { chunks = [] } = await hear(samples, {
        return_timestamps: "word",
        language: "en",
        task: "transcribe",
      });
      const offset = (start / sound.rate) * 1000;
      const longest = lengthMs(part);
      for (const { text, timestamp } of chunks) {
        const [from, to] = timestamp;
        words.push({
          text: text.trim(),
          startMs: Math.round(offset + from * 1000),
          endMs: Math.round(offset + Math.min(longest, (to ?? longest / 1000) * 1000)),
        });
      }
    }
    return { language: "en", words: words.filter((w) => w.text) };
  };

  return {
    model: "whisper-base",
    usdPerMinute: 0,
    // One at a time: it uses a gigabyte of memory and four cores.
    listen(_key, sound, options) {
      const mine = last.then(() => listen(sound, options));
      last = mine.catch(() => {});
      return mine;
    },
  };
}

/** Loads the model. It is downloaded when somebody first needs it. */
async function load(
  folder: string,
  say?: (message: string) => void,
): Promise<AutomaticSpeechRecognitionPipeline> {
  const name = `whisper-base-${REVISION.slice(0, 7)}`;
  const missing = FILES.filter((file) => !existsSync(join(folder, name, file)));
  if (missing.length) say?.(`Downloading the free speech model (${SIZE}, only once)`);
  for (const file of missing) await download(file, join(folder, name, file));
  // Only when needed: it is large, and most servers use a provider.
  const { env, pipeline: loadPipeline } = await import("@huggingface/transformers");
  env.localModelPath = folder;
  // Otherwise it asks the internet for the newest settings on every start.
  env.allowRemoteModels = false;
  return loadPipeline("automatic-speech-recognition", name, {
    device: "cpu",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
    session_options: { intraOpNumThreads: THREADS },
  });
}

async function download(file: string, path: string) {
  const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(900_000) }).catch(() => null);
  if (!response?.ok || !response.body) {
    throw new AppError(502, "unavailable", "The speech model could not be downloaded. Try again.");
  }
  await mkdir(dirname(path), { recursive: true });
  // Moved into place only when complete, so half a file is never used.
  const part = `${path}.${randomUUID()}`;
  try {
    await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(part));
    await rename(part, path);
  } finally {
    await rm(part, { force: true });
  }
}
