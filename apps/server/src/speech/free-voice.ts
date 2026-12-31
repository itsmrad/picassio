import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { asWritten, type TranscriptWord } from "@picassio/core";
import { AppError } from "../errors.ts";
import type { Maker } from "../generate/maker.ts";
import { line, withMemory } from "../generate/on-server.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import { withoutDirections } from "./directions.ts";
import { ENGINES, type VoiceEngine } from "./engines.ts";
import { fetchFiles } from "./fetch-files.ts";
import { finishVoice } from "./finish.ts";
import { EAR_FILE, misheard, wordsFromLetters } from "./letters.ts";
import { join as joinSounds, lengthMs, type Pcm } from "./pcm.ts";
import type { Said, Wish } from "./voice-child.ts";
import { saidBy } from "./voices.ts";
import { alignScript, splitText } from "./words.ts";

const CHILD = fileURLToPath(new URL("./voice-child.ts", import.meta.url));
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
 * With more than this wrong in the best try, it did not say the line. Not a test of the language: in
 * December 2026 good English with rare names came to 0.5, and Spanish to 0.2.
 */
const NOT_SAID = 0.6;

/** The quiet to cut in. */
const GAP_MS = 60;

/** What is under this, next to the loudest sound, is quiet. */
const QUIET = 0.02;
const BEFORE_MS = 60;
const AFTER_MS = 140;
/** How loud speech is made, and how loud no sample may be. 1 is the most that a file can hold. */
const LOUDNESS = 0.11;
const PEAK = 0.9;

export type Speaker = (wish: Wish, signal: AbortSignal) => Promise<Said>;

/** Voices spoken on this machine: free, and one at a time. A second model listens, and finds slips. */
export function voiceMaker(folder: string, ffmpeg: Ffmpeg, speaker?: Speaker): Maker {
  const inTurn = line();
  const speak = speaker ?? speakerIn(folder);
  return {
    async make({ ownerId, request, references, signal, progress }) {
      await references();
      const id = request.model.split("/")[1]!;
      const engine = ENGINES[id]!;
      const say = (wish: Pick<Wish, "text" | "seed">) =>
        speak({ ...wish, engine: id, voice: request.voice! }, signal);
      const getReady = async () => {
        if (speaker) return;
        const tell = (message: string, done = 0) => progress(done * 0.5, message);
        const files = [EAR_FILE, ...engine.files(request.voice!)];
        await fetchFiles(folder, files, { what: "voice", signal, say: tell });
      };
      // Its voices speak English, whatever the text looks like.
      const { language = "en" } = request.params;
      const reading = saidBy({ ...request, params: { language } });
      // It would read a direction such as [whispers] aloud.
      const plain = withoutDirections(reading.text);
      const parts = splitText(plain, PART_LETTERS).filter((part) => /[\p{L}\p{N}]/u.test(part));
      if (!parts.length) throw new AppError(422, "not_possible", "There are no words to say.");
      const spoken: Spoken[] = [];
      for (const [i, text] of parts.entries()) {
        const done = i && 0.5 + (0.4 * i) / parts.length;
        const wait = (before: number) =>
          progress(
            done,
            before === 1 ? "1 voice is before yours" : `${before} voices are before yours`,
          );
        // A turn for each part, so that nobody waits for all of somebody's long text.
        const part = await inTurn(ownerId, signal, wait, async () => {
          await getReady();
          progress(done || 0.5, "Speaking");
          return sayWell(engine, say, text);
        });
        spoken.push(part);
      }
      const whole = joinSpoken(spoken, engine.pauseMs);
      const { speed = 1 } = request.params;
      progress(0.9, "Finishing the sound");
      const source = await finishVoice(ffmpeg, whole.sound, speed, signal);
      const words = asWritten(reading, whole.words).map(({ text, startMs, endMs }) => ({
        ...{ text, startMs: Math.round(startMs / speed), endMs: Math.round(endMs / speed) },
      }));
      const transcript = { language: request.params.language ?? engine.languages[0]!, words };
      return { mime: "audio/wav", source, transcript, costUsd: 0 };
    },
  };
}

interface Spoken {
  sound: Pcm;
  words: TranscriptWord[];
}

/** Says a text, and says it again when too much of it was wrong. */
async function sayWell(
  { lead: before }: VoiceEngine,
  say: (wish: Pick<Wish, "text" | "seed">) => Promise<Said>,
  text: string,
): Promise<Spoken> {
  const few = wordsOf(text).length < (before?.under ?? 0);
  const lead = few ? `${before!.text} ` : "";
  let best: { said: Sound; heard: TranscriptWord[]; wrong: number } | undefined;
  for (let seed = 1; seed <= TRIES && (best?.wrong ?? 1) > WRONG; seed++) {
    const all = await say({ text: lead + text, seed });
    const words = wordsFromLetters(all.letters, (all.samples.length / all.rate) * 1000);
    const { said, heard } = lead
      ? withoutLead(all, words, lead, text)
      : { said: all, heard: words };
    const wrong = misheard(heard, text);
    if (!best || wrong < best.wrong) best = { said, heard, wrong };
  }
  const { said, heard, wrong } = best!;
  if (wrong > NOT_SAID) {
    const line = text.length > 60 ? `${text.slice(0, 60)}…` : text;
    const message = `The free voice could not say "${line}". Write it in other words, or choose another voice service.`;
    throw new AppError(422, "not_possible", message);
  }
  const { sound, fromMs } = tidy(said);
  const most = lengthMs(sound);
  const inside = (ms: number) => Math.min(most, Math.max(0, ms - fromMs));
  const timed = alignScript(heard, text).map((word) => ({
    ...{ text: word.text, startMs: inside(word.startMs), endMs: inside(word.endMs) },
  }));
  return { sound, words: timed };
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

type Sound = Pick<Said, "samples" | "rate">;

/** Cuts the lead off, where it is quietest before the first word of the line. */
function withoutLead(
  { samples, rate }: Sound,
  heard: TranscriptWord[],
  lead: string,
  text: string,
) {
  const words = alignScript(heard, lead + text);
  const count = wordsOf(lead).length;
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

/** Without the quiet at both ends, and about as loud as every other part, so that all are treated alike. */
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

function joinSpoken(parts: Spoken[], pauseMs: number): Spoken {
  const [first, ...others] = parts;
  let { sound, words } = first!;
  const sounds = [sound];
  let at = lengthMs(sound);
  for (const part of others) {
    const { rate } = sound;
    const pause = { samples: new Int16Array((rate * pauseMs) / 1000), rate };
    const from = at + pauseMs;
    sounds.push(pause, part.sound);
    words = words.concat(
      part.words.map((w) => ({ ...w, startMs: w.startMs + from, endMs: w.endMs + from })),
    );
    at = from + lengthMs(part.sound);
  }
  sound = joinSounds(sounds);
  return { sound, words };
}

/** The models in a process of their own, which ends when nobody has asked for a while. */
export function speakerIn(folder: string): Speaker {
  /** Which one runs. Two at a time would take the memory of both. */
  let running: string | undefined;
  let child: ChildProcess | undefined;
  let idle: NodeJS.Timeout | undefined;
  const stop = () => {
    child?.kill("SIGKILL");
    child = undefined;
  };
  const start = (id: string) => {
    const node = [process.execPath, CHILD, folder, id];
    const [first, ...args] = [...withMemory(ENGINES[id]!.memoryGb), "nice", "-n", "10", ...node];
    // It gets none of our settings, which hold keys, and Node reads TypeScript by itself.
    const started = spawn(first!, args, {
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
    if (running !== wish.engine) stop();
    running = wish.engine;
    child ??= start(wish.engine);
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
