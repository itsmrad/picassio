import { type ChildProcess, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TranscriptWord } from "@picassio/core";
import { hashOf } from "../assets/service.ts";
import { saveTo } from "../download.ts";
import { AppError, PlainError } from "../errors.ts";
import { findParts, lengthMs, readPart } from "./pcm.ts";
import { leaveOutQuiet } from "./quiet.ts";
import type { Listener, ListenOptions } from "./types.ts";

const MODEL = "onnx-community/whisper-base_timestamped";
/** Fixed, together with every file, so that nobody can change what we run. */
const REVISION = "608c49e61301901684bc36cac8f74b95ff6b5a8e";
const FILES = [
  {
    path: "config.json",
    size: 2243,
    sha256: "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b",
  },
  {
    path: "generation_config.json",
    size: 3832,
    sha256: "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0",
  },
  {
    path: "preprocessor_config.json",
    size: 339,
    sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  },
  {
    path: "tokenizer.json",
    size: 2_480_466,
    sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  },
  {
    path: "tokenizer_config.json",
    size: 282_682,
    sha256: "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573",
  },
  {
    path: "onnx/encoder_model.onnx",
    size: 82_451_730,
    sha256: "7fcea817bb2be4d86729b521e5a7fcbec28fa743edfed67e882b33ff15852540",
  },
  {
    path: "onnx/decoder_model_merged_q4.onnx",
    size: 123_738_327,
    sha256: "fc1902ce2e42c69b2346d8e2a98898c60c01da1e6a64ae90f41d22350ac7db13",
  },
];
const SIZE = "210 MB";
const ALL_BYTES = FILES.reduce((sum, { size }) => sum + size, 0);
const DOWNLOAD_MS = 900_000;
/** The model hears 30 seconds at a time. */
const LONGEST_SECONDS = 28;
/**
 * This model marks every word a little late. Measured in December 2026 on 60 voices with known
 * times: before, 17% of the words started within 0.1 s of the right moment, and with this 69%.
 */
const LATE_MS = 120;
/** The model stays in memory this long, for the next transcript. */
const IDLE_MS = 60_000;
const CHILD = fileURLToPath(new URL("./whisper-child.ts", import.meta.url));

type Chunk = { text: string; timestamp: [number, number | null] };

/**
 * Whisper on this machine: free, needs no key, and the sound stays here. For English only, because
 * this small model gets most Hindi words wrong. The model may be used freely (Apache 2.0).
 * Give it one recording at a time.
 */
export function localWhisper(folder: string): Listener {
  let child: ChildProcess | undefined;
  let idle: NodeJS.Timeout | undefined;

  const start = async (signal: AbortSignal, say: ListenOptions["say"]) => {
    const name = `whisper-base-${REVISION.slice(0, 7)}`;
    await fetchModel(join(folder, name), signal, say);
    // It gets none of our settings, which hold keys, and Node reads TypeScript by itself.
    const started = fork(CHILD, [folder, name], {
      env: {},
      execArgv: [],
      serialization: "advanced",
    });
    const gone = () => {
      if (child === started) child = undefined;
    };
    // Without a listener for "error", one failed start would stop the whole server.
    started.once("exit", gone).on("error", gone);
    return started;
  };
  const stop = () => {
    child?.kill("SIGKILL");
    child = undefined;
  };

  return {
    model: "whisper-base",
    usdPerMinute: 0,
    async listen(_key, sound, { signal = new AbortController().signal, say }) {
      clearTimeout(idle);
      const words: TranscriptWord[] = [];
      try {
        child ??= await start(signal, say);
        const engine = child;
        say?.("Listening in English");
        for (const { start, end } of await findParts(sound, LONGEST_SECONDS)) {
          say?.("Listening in English", start / sound.samples);
          const part = await readPart(sound, start, end);
          // Whisper invents words for silence.
          if (part.samples.every((s) => Math.abs(s) < 100)) continue;
          const samples = Float32Array.from(part.samples, (s) => s / 32_768);
          const offset = (start / sound.rate) * 1000;
          const longest = lengthMs(part);
          const at = (seconds: number | null) =>
            Math.max(0, Math.min(longest, (seconds ?? longest) * 1000) - LATE_MS);
          const heard = wholeWords(await hear(engine, samples, signal)).map(
            ({ text, timestamp: [from, to] }) => ({
              text: text.trim(),
              startMs: at(from),
              endMs: at(to),
            }),
          );
          for (const { text, startMs, endMs } of leaveOutQuiet(heard, part)) {
            words.push({
              text,
              startMs: Math.round(offset + startMs),
              endMs: Math.round(offset + endMs),
            });
          }
        }
      } catch (error) {
        stop();
        throw error;
      }
      idle = setTimeout(stop, IDLE_MS).unref();
      return { language: "en", words: words.filter((w) => w.text) };
    },
  };
}

/** The model splits "high-resolution" in two, and only its first part starts with a space. */
export function wholeWords(chunks: Chunk[]): Chunk[] {
  const words: Chunk[] = [];
  for (const { text, timestamp } of chunks) {
    const last = words.at(-1);
    if (!last || /^\s/.test(text)) words.push({ text, timestamp });
    else
      words[words.length - 1] = {
        text: last.text + text,
        timestamp: [last.timestamp[0], timestamp[1]],
      };
  }
  return words;
}

async function hear(child: ChildProcess, samples: Float32Array, stop: AbortSignal) {
  const done = new AbortController();
  const signal = AbortSignal.any([stop, done.signal]);
  try {
    const answer = once(child, "message", { signal });
    const died = once(child, "exit", { signal }).then(() => {
      throw new Error("exit");
    });
    child.send(samples);
    const [chunks] = await Promise.race([answer, died]);
    return chunks as Chunk[];
  } catch (cause) {
    stop.throwIfAborted();
    throw new PlainError("The speech model stopped. Try again.", { cause });
  } finally {
    done.abort();
  }
}

/** Downloads what is not there yet, or not what we expect. */
async function fetchModel(folder: string, signal: AbortSignal, say: ListenOptions["say"]) {
  let have = 0;
  for (const file of FILES) {
    const path = join(folder, file.path);
    if ((await hashOf(createReadStream(path)).catch(() => null)) === file.sha256) {
      have += file.size;
      continue;
    }
    const tell = () =>
      say?.(`Downloading the free speech model (${SIZE}, only once)`, have / ALL_BYTES);
    tell();
    const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${file.path}`;
    const both = AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)]);
    const answer = await fetch(url, { signal: both }).catch(() => null);
    signal.throwIfAborted();
    if (!answer?.ok) {
      throw new AppError(
        502,
        "unavailable",
        "The speech model could not be downloaded. Try again.",
      );
    }
    const count = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, out) {
        have += chunk.length;
        tell();
        out.enqueue(chunk);
      },
    });
    const response = new Response(answer.body?.pipeThrough(count));
    await mkdir(dirname(path), { recursive: true });
    // Moved into place only when it is complete and right.
    const part = `${path}.${randomUUID()}`;
    try {
      await saveTo(part, response, { most: file.size, signal: both });
      if ((await hashOf(createReadStream(part))) !== file.sha256) {
        const message =
          "Something else arrived instead of the speech model. Check this server's internet connection, then try again.";
        throw new AppError(502, "wrong_file", message);
      }
      await rename(part, path);
    } finally {
      await rm(part, { force: true });
    }
  }
}
