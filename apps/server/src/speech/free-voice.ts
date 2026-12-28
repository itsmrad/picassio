import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TranscriptWord } from "@picassio/core";
import { AppError } from "../errors.ts";
import type { Maker } from "../generate/maker.ts";
import { line, withMemory } from "../generate/on-server.ts";
import { convert } from "../media/convert.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import { fetchFiles, type WantedFile } from "./fetch-files.ts";
import { voiceFile } from "./free-voices.ts";
import { misheard, wordsFromLetters } from "./letters.ts";
import { join as joinSounds, lengthMs, type Pcm, toWav } from "./pcm.ts";
import { readingOf, timesOfWritten, wordsOf } from "./reading.ts";
import type { Said, Wish } from "./voice-child.ts";
import { alignScript, splitText } from "./words.ts";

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
const CHILD = fileURLToPath(new URL("./voice-child.ts", import.meta.url));

const MEMORY_GB = 2;
/** For one part of a text, with the time to load the models. */
const LIMIT_MS = 120_000;
/** The models stay in memory this long, for the next line. */
const IDLE_MS = 60_000;
/** Longer texts are spoken in parts, so that a slip costs only its own part again. */
const PART_LETTERS = 240;
/** Said again when more of it than this was heard wrong. The best try counts. */
const WRONG = 0.25;
const TRIES = 4;

/**
 * The model swallows a word that stands alone. So a line of fewer words than this comes after a lead,
 * which is cut off again. Measured in December 2026 with 10 voices and 5 such lines: of the letters, 60%
 * were heard wrong without it, and 3% with it.
 */
const FEW_WORDS = 4;
const LEAD = "Listen to me now.";
/** The quiet to cut in. */
const GAP_MS = 60;

/** What is under this, next to the loudest sound, is quiet. */
const QUIET = 0.02;
const BEFORE_MS = 60;
const AFTER_MS = 140;
/** Between two parts of a longer text. */
const PAUSE_MS = 320;
/** How loud speech is made, and how loud no sample may be. 1 is the most that a file can hold. */
const LOUDNESS = 0.11;
const PEAK = 0.9;

export type Speaker = (wish: Wish, signal: AbortSignal) => Promise<Said>;

/**
 * Voices spoken by Phonon (Apache 2.0) on this machine: free, in English, and one at a time. The
 * model does not tell when it says a word, so a second one listens, and also finds slips.
 */
export function voiceMaker(folder: string, ffmpeg: Ffmpeg, speaker?: Speaker): Maker {
  const inTurn = line();
  const speak = speaker ?? speakerIn(folder);
  return {
    async make({ request, references, signal, progress }) {
      await references();
      const say = (before: number) =>
        progress(0, before === 1 ? "1 voice is before yours" : `${before} voices are before yours`);
      return inTurn(signal, say, async () => {
        const files = [...FILES, voiceFile(request.voice!)];
        if (!speaker) {
          const tell = (message: string, done = 0) => progress(done * 0.5, message);
          await fetchFiles(folder, files, { what: "voice", signal, say: tell });
        }
        // It would read a direction such as [whispers] aloud.
        const plain = request.prompt.replace(/\[[^\]]*\]/g, " ");
        const parts = splitText(plain, PART_LETTERS);
        if (!parts.length) throw new AppError(422, "not_possible", "There are no words to say.");
        const spoken = [];
        for (const [i, text] of parts.entries()) {
          progress(0.5 + (0.4 * i) / parts.length, "Speaking");
          spoken.push(await sayWell(speak, text, files.at(-1)!.path, signal));
        }
        const whole = joinSpoken(spoken);
        const { speed = 1 } = request.params;
        const source = await atSpeed(ffmpeg, toWav(whole.sound), speed, signal);
        const words = whole.words.map(({ text, startMs, endMs }) => ({
          ...{ text, startMs: Math.round(startMs / speed), endMs: Math.round(endMs / speed) },
        }));
        const transcript = { language: "en", words };
        return { mime: "audio/wav", source, transcript, costUsd: 0 };
      });
    },
  };
}

interface Spoken {
  sound: Pcm;
  words: TranscriptWord[];
}

/** Says a text, and says it again when too much of it was wrong. */
async function sayWell(
  speak: Speaker,
  text: string,
  voice: string,
  signal: AbortSignal,
): Promise<Spoken> {
  const reading = readingOf(text);
  const lead = wordsOf(reading.said).length < FEW_WORDS ? `${LEAD} ` : "";
  let best: { said: Sound; heard: TranscriptWord[]; wrong: number } | undefined;
  for (let seed = 1; seed <= TRIES && (best?.wrong ?? 1) > WRONG; seed++) {
    const all = await speak({ text: lead + reading.said, voice, seed }, signal);
    const letters = wordsFromLetters(all.letters, (all.samples.length / all.rate) * 1000);
    const { said, heard } = lead
      ? withoutLead(all, letters, lead + reading.said)
      : { said: all, heard: letters };
    const wrong = misheard(heard, reading.said);
    if (!best || wrong < best.wrong) best = { said, heard, wrong };
  }
  const { said, heard } = best!;
  const { sound, fromMs } = tidy(said);
  const most = lengthMs(sound);
  const inside = (ms: number) => Math.min(most, Math.max(0, ms - fromMs));
  const timed = alignScript(heard, reading.said).map((word) => ({
    ...{ text: word.text, startMs: inside(word.startMs), endMs: inside(word.endMs) },
  }));
  return { sound, words: timesOfWritten(timed, reading) };
}

type Sound = Pick<Said, "samples" | "rate">;

/** Cuts the lead off, where it is quietest before the first word of the line. */
function withoutLead({ samples, rate }: Sound, heard: TranscriptWord[], text: string) {
  const words = alignScript(heard, text);
  const count = wordsOf(LEAD).length;
  const at = (ms: number) => Math.floor((ms / 1000) * rate);
  const gap = at(GAP_MS);
  const last = at(words[count]!.startMs);
  let [cut, lowest] = [last, Number.POSITIVE_INFINITY];
  for (let from = at(words[count - 1]!.startMs); from <= last; from += at(5)) {
    const level = samples.subarray(from, from + gap).reduce((sum, v) => sum + v * v, 0);
    if (level < lowest) [cut, lowest] = [from + gap / 2, level];
  }
  const cutMs = (cut / rate) * 1000;
  return {
    said: { samples: samples.subarray(cut), rate },
    heard: heard
      .filter((word) => word.endMs > cutMs)
      .map((word) => ({
        ...{ text: word.text, endMs: word.endMs - cutMs },
        startMs: Math.max(0, word.startMs - cutMs),
      })),
  };
}

/** Without the quiet at both ends, and as loud as every other voice. */
export function tidy({ samples, rate }: Sound) {
  const step = Math.round(rate / 100);
  const levels = Array.from({ length: Math.ceil(samples.length / step) }, (_, i) => {
    const part = samples.subarray(i * step, (i + 1) * step);
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
  });
  const quiet = Math.max(...levels) * QUIET;
  const loud = levels.filter((level) => level > quiet * 5);
  const first = Math.max(
    0,
    levels.findIndex((level) => level > quiet),
  );
  const last = levels.findLastIndex((level) => level > quiet);
  const from = Math.max(0, first * step - (rate * BEFORE_MS) / 1000);
  const kept = samples.subarray(from, (last + 1) * step + (rate * AFTER_MS) / 1000);
  const level = Math.sqrt(loud.reduce((sum, v) => sum + v * v, 0) / Math.max(1, loud.length));
  const peak = kept.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  const gain = peak ? Math.min(LOUDNESS / level, PEAK / peak) : 1;
  const fade = (rate * 10) / 1000;
  const sound = Int16Array.from(kept, (v, i) => {
    const edge = Math.min(1, i / fade, (kept.length - 1 - i) / fade);
    return Math.round(v * gain * edge * 32_767);
  });
  return { sound: { samples: sound, rate }, fromMs: (from / rate) * 1000 };
}

function joinSpoken(parts: Spoken[]): Spoken {
  const [first, ...others] = parts;
  let { sound, words } = first!;
  const sounds = [sound];
  let at = lengthMs(sound);
  for (const part of others) {
    const { rate } = sound;
    const pause = { samples: new Int16Array((rate * PAUSE_MS) / 1000), rate };
    const from = at + PAUSE_MS;
    sounds.push(pause, part.sound);
    words = words.concat(
      part.words.map((w) => ({ ...w, startMs: w.startMs + from, endMs: w.endMs + from })),
    );
    at = from + lengthMs(part.sound);
  }
  sound = joinSounds(sounds);
  return { sound, words };
}

/** Slower or faster, at the same pitch. */
async function atSpeed(ffmpeg: Ffmpeg, wav: Buffer, speed: number, signal: AbortSignal) {
  if (speed === 1) return wav;
  const work = await mkdtemp(join(tmpdir(), "picassio-voice-"));
  try {
    const [from, to] = [join(work, "from.wav"), join(work, "to.wav")];
    await writeFile(from, wav);
    await convert(ffmpeg, ["-i", from, "-af", `atempo=${speed}`, to], signal);
    return await readFile(to);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The models in a process of their own, which ends when nobody has asked for a while. */
export function speakerIn(folder: string): Speaker {
  let child: ChildProcess | undefined;
  let idle: NodeJS.Timeout | undefined;
  const stop = () => {
    child?.kill("SIGKILL");
    child = undefined;
  };
  const start = () => {
    const node = [process.execPath, CHILD, folder];
    const [program, ...args] = [...withMemory(MEMORY_GB), "nice", "-n", "10", ...node];
    // It gets none of our settings, which hold keys, and Node reads TypeScript by itself.
    const started = spawn(program!, args, {
      env: { PATH: process.env.PATH },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      serialization: "advanced",
    });
    const gone = () => {
      if (child === started) child = undefined;
    };
    // Without a listener for "error", one failed start would stop the whole server.
    started.once("exit", gone).on("error", gone);
    return started;
  };
  return async (wish, stopped) => {
    clearTimeout(idle);
    stopped.throwIfAborted();
    child ??= start();
    const engine = child;
    const done = new AbortController();
    const late = AbortSignal.timeout(LIMIT_MS);
    const signal = AbortSignal.any([stopped, late, done.signal]);
    try {
      const answer = once(engine, "message", { signal });
      const died = once(engine, "exit", { signal }).then(([code, how]) => {
        throw new Error(`It ended with ${code ?? how}`);
      });
      died.catch(() => {});
      engine.send(wish);
      const [said] = await Promise.race([answer, died]);
      idle = setTimeout(stop, IDLE_MS).unref();
      return said as Said;
    } catch (cause) {
      stop();
      stopped.throwIfAborted();
      const message = "This server could not make the voice. Try again, or choose another service.";
      throw new AppError(503, "unavailable", message, { cause });
    } finally {
      done.abort();
    }
  };
}
