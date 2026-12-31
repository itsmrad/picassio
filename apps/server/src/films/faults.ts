import { type Clip, clipEnd, type ProjectDoc, type Range, type SpokenWord } from "@picassio/core";
import { sec, span } from "../agent/time.ts";
import { inventedFigures, misspelledNames, oneLetterApart, plain } from "../studio/facts.ts";
import { type Figure, figuresIn, MONEY, overlap } from "../studio/numbers.ts";
import type { Made } from "./index-page.ts";

/** What code alone can say about a finished film. Nothing here draws, listens, or waits. */

export interface Fault {
  /** The shot that has to be made again, unless the timeline or the sound is wrong. */
  shot?: string;
  atMs: number;
  what: string;
  fix: string;
  /** Wrong for every viewer. The others can be meant, so the model decides. */
  isSure: boolean;
}

/** A shot as it lies on the timeline. */
export interface Shot {
  id: string;
  line: string;
  /** What the video on the timeline was made from. */
  made: Made;
  assetId: string;
  startMs: number;
  endMs: number;
  /** Nobody has cut it, so its words are where they were. */
  isWhole: boolean;
}

const quote = (text: string) => JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}...` : text);
const wordsOf = (text: string) => plain(text).split(" ").filter(Boolean);
const shotAt = (shots: Shot[], ms: number) =>
  shots.find(({ startMs, endMs }) => startMs <= ms && endMs > ms);
const middle = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1] ?? 0;

// The picture ----------------------------------------------------------------------------------

/** One small gray picture of the film, without captions. */
export interface Frame {
  /** The brightest place, and how far the darkest is from it. */
  high: number;
  spread: number;
  /** Compared with a quarter of a second earlier: the largest change, and how much of it changed. */
  change: number;
  moved: number;
}

/** Of 255. A phone shows nothing of a picture that is darker, or that has less between dark and light. */
const [DARK, PLAIN] = [40, 12];
/** What reading a video again changes in it, at most, and what an eye sees move. */
const [SAME, SEEN] = [3, 8];
/** Measured on three good films: in a quarter of a second, more than 1% of each picture moves. */
const LEAST_MOVED = 0.002;
const STILL_MS = 1500;
/** An empty picture this short can be a hard cut that was meant. */
const FLASH_MS = 300;

export function framesIn(pixels: Buffer, size: number, back: number): Frame[] {
  return Array.from({ length: Math.floor(pixels.length / size) }, (_, n) => {
    const start = n * size;
    const before = n >= back ? start - back * size : undefined;
    let [low, high, change, moved] = [255, 0, 0, 0];
    for (let i = 0; i < size; i++) {
      const now = pixels[start + i]!;
      if (now < low) low = now;
      if (now > high) high = now;
      const other = before === undefined ? 255 : Math.abs(now - pixels[before + i]!);
      if (other > change) change = other;
      if (other > SEEN) moved++;
    }
    return { high, spread: high - low, change, moved: moved / size };
  });
}

export function pictureFaults(frames: Frame[], fps: number, back: number, shots: Shot[]): Fault[] {
  const at = (i: number) => Math.round((i * 1000) / fps);
  const empty = ({ high, spread }: Frame) => high < DARK || spread < PLAIN;
  const nothing = runs(frames.map(empty)).map(([from, to]): Fault => {
    const id = shotAt(shots, at((from + to) / 2))?.id;
    return {
      ...{ shot: id, atMs: at(from) },
      what: `The picture is empty from ${span(at(from), at(to))}s.`,
      fix: id
        ? `Something has to be seen in shot ${id} at every second, also at its first and last.`
        : "No shot is there. Close the gap, or film the shot that is missing with film_render.",
      isSure: !from || at(to - from) >= FLASH_MS,
    };
  });
  const still = runs(
    frames.map((f) => !empty(f) && (f.change <= SAME || f.moved < LEAST_MOVED)),
  ).flatMap(([first, to]): Fault[] => {
    const from = Math.max(0, first - back);
    if (at(to - from) < STILL_MS) return [];
    const id = shotAt(shots, at((from + to) / 2))?.id;
    return [
      {
        ...{ shot: id, atMs: at(from), isSure: !!id },
        what: `The picture stands still from ${span(at(from), at(to))}s.`,
        fix: "Let the deed go on there, or the world behind it move.",
      },
    ];
  });
  return [...nothing, ...still];
}

/** First and after the last of each row of true. */
export function runs(all: boolean[]): Range[] {
  const found: Range[] = [];
  for (const [i, is] of all.entries()) {
    if (!is) continue;
    const last = found.at(-1);
    if (last?.[1] === i) last[1]++;
    else found.push([i, i + 1]);
  }
  return found;
}

// The timeline ---------------------------------------------------------------------------------

/** Ends this far apart are heard and seen as one. */
const TOGETHER_MS = 150;
const EMPTY_END_MS = 3000;

export function endFaults(doc: ProjectDoc, words: SpokenWord[]): Fault[] {
  const endOf = (wanted: (role: string, clip: Clip) => boolean) =>
    Math.max(
      0,
      ...doc.tracks.flatMap((t) =>
        t.hidden || t.muted ? [] : t.clips.filter((c) => wanted(t.role, c)).map(clipEnd),
      ),
    );
  const picture = endOf((_, { type }) => type !== "audio" && type !== "caption");
  const others = endOf((_, { type }) => type === "audio" || type === "caption");
  const music = endOf((role) => role === "music");
  const last = words.at(-1);
  const faults: Fault[] = [];
  if (others > picture + TOGETHER_MS)
    faults.push({
      atMs: picture,
      what: `Sound or captions go on for ${sec(others - picture)}s after the last picture.`,
      fix: `Let them end at ${sec(picture)}s, with change_clips.`,
      isSure: true,
    });
  if (music && music < picture - 1000)
    faults.push({
      atMs: music,
      what: `The music stops ${sec(picture - music)}s before the film ends.`,
      fix: "Let it go on to the last picture.",
      isSure: false,
    });
  if (last && picture - last.endMs > EMPTY_END_MS)
    faults.push({
      atMs: last.endMs,
      what: `After the last word, the film goes on for ${sec(picture - last.endMs)}s.`,
      fix: "Unless that is meant, end it sooner.",
      isSure: false,
    });
  if (last && picture - last.endMs < 200)
    faults.push({
      atMs: picture,
      what: "The film stops right on its last word, as if it broke off.",
      fix: "Film the last shot again, so that it gets its quiet end.",
      isSure: true,
    });
  return faults;
}

/** Each voice has to be under its own shot, whole. */
export function voiceFaults(doc: ProjectDoc, shots: Shot[]): Fault[] {
  const clips = doc.tracks.flatMap((track) =>
    track.role === "main" ? [] : track.clips.map((clip) => ({ clip, isMuted: track.muted })),
  );
  return shots.flatMap(({ id, made, startMs, endMs, isWhole }): Fault[] => {
    const file = made.voice && doc.assets[made.voice];
    if (!made.voice || !isWhole) return [];
    const wrong = (what: string, fix: string) => [
      { shot: id, atMs: startMs, what, fix, isSure: true },
    ];
    const found = clips.find(({ clip }) => clip.type === "audio" && clip.assetId === made.voice);
    if (!found || found.isMuted || (found.clip.type === "audio" && found.clip.muted))
      return wrong(
        `The voice of shot ${id} is not heard.`,
        "Put its file back with add_media, or unmute it.",
      );
    const { clip } = found;
    if (clip.type !== "audio") return [];
    const played = clip.inMs + clip.durationMs * clip.speed;
    if (clip.inMs > TOGETHER_MS || (file && (file.durationMs ?? 0) - played > TOGETHER_MS))
      return wrong(`The voice of shot ${id} is cut off.`, "Let the whole file play.");
    if (clip.startMs < startMs - TOGETHER_MS || clipEnd(clip) > endMs + TOGETHER_MS)
      return wrong(
        `The voice of shot ${id} plays from ${span(clip.startMs, clipEnd(clip))}s, and its picture from ${span(startMs, endMs)}s.`,
        `Move the voice to ${sec(startMs + 100)}s.`,
      );
    return [];
  });
}

/** More than this off is seen. */
const LATE_MS = 350;
/** A caption word farther away than this is another word. */
const FAR_MS = 4000;
const MOST_MISSING = 0.2;

/** Whether the captions show each word when it is said, or when it is to be read. */
export function captionFaults(doc: ProjectDoc, shots: Shot[], words: SpokenWord[]): Fault[] {
  const shown = doc.tracks
    .filter(({ role, hidden }) => role === "captions" && !hidden)
    .flatMap(({ clips }) => clips)
    .flatMap((clip) =>
      clip.type === "caption"
        ? clip.words.map((w) => ({ text: plain(w.text), ms: clip.startMs + w.startMs }))
        : [],
    );
  return shots.flatMap((shot): Fault[] => {
    const { id, made, startMs, endMs, isWhole } = shot;
    // Somebody who speaks is heard without captions too.
    if (!isWhole || (made.voice && !shown.length)) return [];
    const wanted = made.voice
      ? words.filter((w) => w.startMs >= startMs && w.startMs < endMs)
      : made.words.map(({ text, from }) => ({ text, startMs: startMs + from * 1000 }));
    if (!wanted.length) return [];
    const off = wanted.flatMap(({ text, startMs: ms }) => {
      const near = shown
        .filter((s) => s.text === plain(text) && Math.abs(s.ms - ms) < FAR_MS)
        .map((s) => s.ms - ms);
      return near.length ? [near.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))] : [];
    });
    const wrong = (what: string) => [
      {
        ...{ shot: id, atMs: startMs, what, isSure: true },
        fix: "Remove the captions there and make them again with captions.",
      },
    ];
    if (off.length < wanted.length * (1 - MOST_MISSING))
      return wrong(
        `The captions of shot ${id} leave out or change ${wanted.length - off.length} of ${wanted.length} words.`,
      );
    const late = middle(off);
    return Math.abs(late) > LATE_MS
      ? wrong(
          `The captions of shot ${id} come ${sec(Math.abs(late))}s too ${late > 0 ? "late" : "early"}.`,
        )
      : [];
  });
}

// What is said and written -----------------------------------------------------------------------

/** What a page writes into its picture, as far as the page alone tells. Numbers that count up are not in it. */
export function textIn(page: string): string {
  const scripts = [...page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(([, s]) => s!);
  const seen = page
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
  // A script writes with texts that begin like a name or a price. Others are names of its own.
  const written = scripts.flatMap((script) =>
    [...script.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)]
      .map(([, , text]) => text!)
      .filter((text) => /^\s*(\p{Lu}|\p{Sc}|Rs\b)/u.test(text) && !text.includes("${")),
  );
  return [seen, ...written]
    .join(" \n ")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

const moneyIn = (text: string) =>
  figuresIn(text).filter(
    ({ units, values }) => values.some(Boolean) && units.some((unit) => MONEY.includes(unit)),
  );
const isSame = (a: Figure, b: Figure) =>
  overlap(a.values, b.values) && a.units.some((unit) => b.units.includes(unit));
const priceText = ({ text, units }: Figure) => `${units.find((u) => MONEY.includes(u))}${text}`;
const inCapitals = (text: string) => text.replace(/(?<!\p{L})\p{L}/gu, (l) => l.toUpperCase());

/**
 * Prices, numbers, and names that differ from what the person wrote. `given` is all they wrote, or undefined
 * when nobody knows it, and `reads` what the model read in the pictures of a shot.
 */
export function textFaults(
  shots: Shot[],
  given: string | undefined,
  reads: Map<string, string> = new Map(),
): Fault[] {
  const lines = shots.map(({ line }) => line).join("\n");
  const wanted = moneyIn(given ?? "");
  const all = shots.map((shot, i) => {
    // What all shots share is told once.
    const page = textIn(`${i ? "" : shot.made.shared}\n${shot.made.page}`);
    return { shot, page, written: `${page}\n${reads.get(shot.id) ?? ""}` };
  });
  const faults = all.flatMap(({ shot: { id, startMs, line }, page, written }): Fault[] => {
    const about = { shot: id, atMs: startMs };
    const prices = given === undefined ? [] : moneyIn(`${line}\n${written}`);
    const wrong = new Set(
      prices.filter((price) => !wanted.some((w) => isSame(price, w))).map(priceText),
    );
    const spelled = [
      ...misspelledNames(inCapitals(written), inCapitals(`x ${given ?? ""} x ${lines}`)),
      ...misspelledNames(inCapitals(line), inCapitals(`x ${given ?? ""}`)),
    ].filter(({ sure }) => sure);
    const unsaid = inventedFigures("text", `${page}\n${reads.get(id) ?? ""}`, `${given}\n${lines}`);
    const money = new Set(prices.map(({ text }) => text.trim()));
    const numbers = unsaid.filter((text) => !money.has(text));
    return [
      ...[...wrong].map((price) => ({
        ...about,
        what: wanted.length
          ? `Shot ${id} says ${price}, and the user wrote ${wanted.map(priceText).join(" and ")}.`
          : `Shot ${id} says ${price}, a price that the user never gave.`,
        fix: "Write prices exactly as the user did, and no other ones.",
        isSure: wanted.length > 0,
      })),
      ...spelled.map(({ wrong, right }) => ({
        ...about,
        what: `Shot ${id} spells ${quote(wrong)}, and elsewhere it is ${quote(right)}.`,
        fix: `Write ${quote(right)}.`,
        isSure: true,
      })),
      ...(numbers.length
        ? [
            {
              ...about,
              what: `Shot ${id} shows ${numbers.slice(0, 3).join(", ")}, which nobody says or gave.`,
              fix: "Take it out unless you are sure of it and it helps the sentence.",
              isSure: false,
            },
          ]
        : []),
    ];
  });
  const told = moneyIn(all.map(({ written }) => `${lines}\n${written}`).join("\n"));
  const lost = wanted.filter((price) => !told.some((t) => isSame(t, price)));
  if (lost.length)
    faults.push({
      atMs: shots.at(-1)?.startMs ?? 0,
      what: `${lost.map(priceText).join(" and ")}, which the user wrote, is nowhere in the film.`,
      fix: "If it is the price of what the film sells, show it large in the last shot.",
      isSure: false,
    });
  return faults;
}

/** Said as numbers or as words, so a listener can write them otherwise. */
const isNumber = (word: string) => /\d/.test(word) || figuresIn(word).length > 0;

/** How well what is heard follows a line. */
export function heardAs(line: string, heard: string) {
  const [said, got] = [line.replace(/\[[^\]]*\]/g, " "), heard].map((text) =>
    wordsOf(text.replace(/['’]/g, "")).filter((word) => !isNumber(word)),
  ) as [string[], string[]];
  const alike = (a: string, b: string) => a === b || (a.length > 3 && oneLetterApart(a, b));
  // The longest row of words that both have in the same order.
  const best = Array.from({ length: said.length + 1 }, () => new Uint16Array(got.length + 1));
  for (let i = said.length - 1; i >= 0; i--)
    for (let j = got.length - 1; j >= 0; j--)
      best[i]![j] = alike(said[i]!, got[j]!)
        ? best[i + 1]![j + 1]! + 1
        : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  const missing = said.map(() => true);
  const extra = got.map(() => true);
  for (let i = 0, j = 0; i < said.length && j < got.length; ) {
    if (alike(said[i]!, got[j]!)) {
      missing[i++] = false;
      extra[j++] = false;
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  const longest = (all: boolean[]) => Math.max(0, ...runs(all).map(([a, b]) => b - a));
  return {
    words: said.length,
    missing: missing.filter(Boolean).length,
    isWrong:
      Math.max(longest(missing), longest(extra)) >= 3 ||
      missing.filter(Boolean).length > Math.max(1, said.length / 3),
  };
}

/** A word can begin a little before its shot. */
const EARLY_MS = 300;

/** Lines that are not heard as they are written. `heard` is what a model hears in all voices together. */
export function heardFaults(
  shots: Shot[],
  heard: { text: string; startMs: number; endMs: number }[],
): Fault[] {
  const spoken = shots.filter(({ made, line, isWhole }) => made.voice && line && isWhole);
  const all = spoken.map((shot) => {
    const there = heard.filter(({ startMs, endMs }) => {
      const ms = (startMs + endMs) / 2;
      return ms >= shot.startMs - EARLY_MS && ms < shot.endMs + EARLY_MS;
    });
    const text = there.map((w) => w.text).join(" ");
    return { shot, text, ...heardAs(shot.line, text) };
  });
  const sum = (key: "words" | "missing") => all.reduce((total, one) => total + one[key], 0);
  // The listener knows only English. When it follows nothing at all, it is probably at fault.
  const isLost = sum("missing") > sum("words") * 0.6;
  return all
    .filter(({ isWrong }) => isWrong)
    .map(({ shot, text }) => ({
      ...{ shot: shot.id, atMs: shot.startMs, isSure: !isLost },
      what: `The line of shot ${shot.id} is ${quote(shot.line)}, and what is heard is ${text ? quote(text) : "nothing"}.`,
      fix: isLost
        ? "If the voice does not speak English, this means nothing."
        : "Make its voice again, with exactly this line.",
    }));
}

// The sound ------------------------------------------------------------------------------------

/** Decibels of each stretch of sound of `STEP_MS`. */
export const STEP_MS = 50;
export function loudIn(sound: Buffer, rate: number): number[] {
  const each = (rate * STEP_MS) / 1000;
  return Array.from({ length: Math.floor(sound.length / 2 / each) }, (_, step) => {
    let sum = 0;
    for (let i = step * each; i < (step + 1) * each; i++)
      sum += (sound.readInt16LE(i * 2) / 32768) ** 2;
    return 10 * Math.log10(sum / each + 1e-12);
  });
}

const SILENT_DB = -55;
const HOLE_MS = 1500;
/** Voice over all else: what is asked for, and what is still let through. */
const [WANTED_DB, LEAST_DB] = [12, 7];
/** A line this much quieter than the others is a mistake. */
const QUIETER_DB = 8;

/** `voice` and `rest` are the two parts of the mix, before it gets its final loudness. */
export function soundFaults(
  { voice, rest }: { voice: number[]; rest: number[] },
  shots: Shot[],
): Fault[] {
  const both = voice.map((db, i) => Math.max(db, rest[i] ?? -120));
  if (both.every((db) => db < SILENT_DB))
    return [
      {
        ...{ atMs: 0, what: "The film has no sound at all.", isSure: false },
        fix: "Unless the user wants it silent, add music and effects as the guide says.",
      },
    ];
  const holes = runs(both.map((db) => db < SILENT_DB)).flatMap(([from, to]): Fault[] =>
    (to - from) * STEP_MS < HOLE_MS
      ? []
      : [
          {
            atMs: from * STEP_MS,
            what: `Nothing is heard from ${span(from * STEP_MS, to * STEP_MS)}s.`,
            fix: "Put music or an effect there, unless the quiet is meant.",
            isSure: false,
          },
        ],
  );
  const mean = (all: number[]) =>
    10 *
    Math.log10(all.reduce((sum, db) => sum + 10 ** (db / 10), 1e-12) / Math.max(1, all.length));
  // Only where somebody really speaks, not the quiet around it.
  const spoken = shots
    .filter(({ made }) => made.voice)
    .map((shot) => {
      const steps = voice
        .map((db, i) => ({ db, under: rest[i] ?? -120 }))
        .slice(Math.round(shot.startMs / STEP_MS), Math.round(shot.endMs / STEP_MS))
        .filter(({ db }) => db > -45);
      return {
        shot,
        isHeard: steps.length > 0,
        voice: mean(steps.map(({ db }) => db)),
        under: mean(steps.map(({ under }) => under)),
      };
    })
    .filter(({ isHeard }) => isHeard);
  const usual = middle(spoken.map((s) => s.voice));
  return [
    ...holes,
    ...spoken.flatMap(({ shot: { id, startMs }, voice, under }): Fault[] => {
      const faults: Fault[] = [];
      if (voice < usual - QUIETER_DB)
        faults.push({
          atMs: startMs,
          what: `The voice in shot ${id} is ${Math.round(usual - voice)} dB quieter than in the others.`,
          fix: `Raise the volume of that voice clip by ${Math.round(usual - voice)} dB with change_clips.`,
          isSure: true,
        });
      else if (under > SILENT_DB && voice - under < LEAST_DB)
        faults.push({
          atMs: startMs,
          what: `Music or effects are ${voice > under ? `only ${Math.round(voice - under)} dB under` : "louder than"} the voice in shot ${id}, so its words are hard to hear.`,
          fix: `Make them ${Math.round(WANTED_DB - (voice - under))} dB quieter with sound or change_clips.`,
          isSure: true,
        });
      return faults;
    }),
  ];
}
