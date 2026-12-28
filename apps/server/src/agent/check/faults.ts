import {
  type Clip,
  clipEnd,
  isSourced,
  isTall,
  type ProjectDoc,
  phrases,
  projectDurationMs,
  type Range,
  SAFE,
  type SpokenWord,
  type Transcripts,
} from "@picassio/core";
import { lintGraphic, readGraphic } from "@picassio/graphics";
import { type ClipBox, soundRuns } from "@picassio/render";
import { sec, span } from "../time.ts";

/** What code alone can say about a finished film. Nothing here draws, listens, or waits. */

export interface Fault {
  atMs: number;
  what: string;
  /** Which tool puts it right, and how. */
  fix: string;
  /** Wrong for every viewer. The others can be meant, so the assistant decides. */
  isSure: boolean;
}

/** How a clip is called in the tools. */
export type Named = (clip: Clip) => string;

const short = (text: string, most = 40) =>
  JSON.stringify(text.length > most ? `${text.slice(0, most)}...` : text);

/** Transcripts are off by about this much, so less than this cut off a word is not known. */
const CUT_MS = 120;

/** Words that a cut goes through, so that half of them is heard. */
export function wordsCutInHalf(doc: ProjectDoc, transcripts: Transcripts, named: Named): Fault[] {
  // Clips that play on without a jump are heard as one.
  return soundRuns(doc).flatMap(({ clips }) => {
    const [first, last] = [clips[0]!, clips.at(-1)!];
    const track = doc.tracks.find((t) => t.clips.includes(first))!;
    if (track.role === "music" || track.role === "sfx") return [];
    const words = transcripts.get(first.assetId) ?? [];
    const from = first.inMs;
    const to = last.inMs + last.durationMs * last.speed;
    const through = (ms: number) =>
      words.find((w) => ms - w.startMs >= CUT_MS && w.endMs - ms >= CUT_MS);
    const [start, end] = [through(from), through(to)];
    const more = (ms: number, speed: number) => (Math.ceil(ms / speed / 50) * 50) / 1000;
    return [
      ...(start
        ? [
            {
              atMs: first.startMs,
              what: `The word ${short(start.text)} is cut in half where ${named(first)} begins.`,
              fix: `change_clips ${named(first)} with trim_start ${-more(from - start.startMs, first.speed)} to hear all of it, or ${more(start.endMs - from, first.speed)} to leave it out.`,
              isSure: true,
            },
          ]
        : []),
      ...(end
        ? [
            {
              atMs: clipEnd(last),
              what: `The word ${short(end.text)} is cut in half where ${named(last)} ends.`,
              fix: `change_clips ${named(last)} with trim_end ${-more(end.endMs - to, last.speed)} to hear all of it, or ${more(to - end.startMs, last.speed)} to leave it out.`,
              isSure: true,
            },
          ]
        : []),
    ];
  });
}

/** Adults read up to 17 letters a second, and need a moment to find the text. */
const LETTERS_A_SECOND = 17;
const FIND_MS = 500;
/** A little fast is still read. */
const HURRY = 0.75;

/** Texts that are gone before anybody has read them, and what the graphics find wrong in themselves. */
export function textFaults(doc: ProjectDoc, named: Named): Fault[] {
  const hasCaptions = doc.tracks.some((t) => t.role === "captions" && !t.hidden && t.clips.length);
  const { width, height } = doc.canvas;
  return shownClips(doc).flatMap((clip): Fault[] => {
    if (clip.type === "text") {
      const letters = [...clip.text.replace(/\s+/g, " ").trim()].length;
      const needs = FIND_MS + (letters / LETTERS_A_SECOND) * 1000;
      if (clip.durationMs >= needs * HURRY) return [];
      return [
        {
          atMs: clip.startMs,
          what: `Nobody can read ${short(clip.text)} in ${sec(clip.durationMs)}s.`,
          fix: `Give ${named(clip)} a duration of ${sec(Math.ceil(needs / 100) * 100)}s, or fewer words.`,
          isSure: true,
        },
      ];
    }
    if (clip.type !== "graphic") return [];
    const spec = readGraphic(clip.graphic);
    if (!spec) {
      const what = `${named(clip)} cannot be drawn, so nothing is seen there.`;
      return [{ atMs: clip.startMs, what, fix: "Make it again with graphic.", isSure: true }];
    }
    const { durationMs } = clip;
    return lintGraphic(spec, { width, height, durationMs, captions: hasCaptions })
      .slice(0, 2)
      .map((what) => ({
        ...{ atMs: clip.startMs, what: `${named(clip)}, ${what}.`, isSure: false },
        fix: `Change it with graphic and clip ${named(clip)}.`,
      }));
  });
}

/** Text that leaves the picture, or lies where phones show their buttons. */
export function outside(
  doc: ProjectDoc,
  clip: Clip,
  box: Pick<ClipBox, "x" | "y" | "width" | "height">,
  named: Named,
): Fault | undefined {
  const { width, height } = doc.canvas;
  const [left, right] = [box.x - box.width / 2, box.x + box.width / 2].map((x) => x / width);
  const [top, bottom] = [box.y - box.height / 2, box.y + box.height / 2].map((y) => y / height);
  const beyond = (area: typeof SAFE, slack: number) =>
    left! < area.left - slack ||
    right! > area.right + slack ||
    top! < area.top - slack ||
    bottom! > area.bottom + slack;
  const text = clip.type === "text" ? short(clip.text) : "The captions";
  const isCut = beyond({ left: 0, right: 1, top: 0, bottom: 1 }, 0.005);
  // Buttons lie at the right and the bottom. The rest of the free area is only a good habit.
  const isCovered = isTall(doc.canvas) && beyond({ ...SAFE, right: 0.88, bottom: 0.78 }, 0.03);
  if (!isCut && !isCovered) return;
  const where = isCut
    ? "reaches out of the picture"
    : "lies where phone apps show their own buttons and text";
  const fix =
    clip.type === "text"
      ? `Give ${named(clip)} a smaller size or shorter lines, and place its middle at x 0.45 and between y 0.2 and 0.6.`
      : "Give captions a height between 0.2 and 0.6 and a size of 0.035.";
  return { atMs: clip.startMs, what: `${text} ${where}.`, fix, isSure: true };
}

/** How the end feels: a film that stops on its last word sounds broken off. */
const BREATH_MS = 200;
const EMPTY_END_MS = 2500;
export function endFaults(doc: ProjectDoc, words: SpokenWord[]): Fault[] {
  const last = words.at(-1);
  const end = projectDurationMs(doc);
  if (!last) return [];
  const left = end - last.endMs;
  if (left < BREATH_MS) {
    const what = `The film stops right on its last word, ${short(last.text)}.`;
    const fix = "Let the last picture stay half a second longer, if there is more of it.";
    return [{ atMs: end, what, fix, isSure: false }];
  }
  if (left > EMPTY_END_MS && !shownClips(doc).some((c) => c.startMs >= last.endMs - 500)) {
    const what = `After the last word, the same picture goes on for ${sec(left)}s.`;
    const fix = `Unless that is meant, cut from ${sec(last.endMs + 800)} to "end".`;
    return [{ atMs: last.endMs, what, fix, isSure: false }];
  }
  return [];
}

export const shownClips = (doc: ProjectDoc) =>
  doc.tracks.flatMap((track) =>
    track.hidden || track.kind === "audio" ? [] : track.clips.filter((c) => c.type !== "caption"),
  );

/** One frame of the small copy, without captions: how much of it is lit, and what changed. */
export interface Frame {
  lit: number;
  /** Darkest to brightest. */
  spread: number;
  /** The largest change of any one place since the frame before. */
  change: number;
  /** How much of it changed since the frame before, from 0 to 1. */
  moved: number;
}

/** Of 255. Darker than this is black on a phone. */
const LIT = 40;
const LEAST_LIT = 0.01;
/** A picture with less than this between its darkest and brightest place shows nothing. */
const PLAIN = 6;
/** What reading a video again changes in it, at most. */
const SAME = 3;
/** From here on, an eye sees that something moved. */
const SEEN = 8;
const STILL_MS = 3000;
/** Films may fade out to black. */
const FADE_OUT_MS = 1000;

export function framesIn(pixels: Buffer, size: number): Frame[] {
  const all: Frame[] = [];
  for (let start = 0; start + size <= pixels.length; start += size) {
    let [lit, low, high, change, moved] = [0, 255, 0, 0, 0];
    for (let i = start; i < start + size; i++) {
      const now = pixels[i]!;
      if (now > LIT) lit++;
      if (now < low) low = now;
      if (now > high) high = now;
      const other = start ? Math.abs(now - pixels[i - size]!) : 0;
      if (other > change) change = other;
      if (other > SEEN) moved++;
    }
    all.push({ lit: lit / size, spread: high - low, change, moved: moved / size });
  }
  return all;
}

export const isEmpty = ({ lit, spread }: Pick<Frame, "lit" | "spread">) =>
  lit < LEAST_LIT || spread < PLAIN;

/** Where nothing is seen, and where the picture stands still. `words` say whether somebody speaks then. */
export function pictureFaults(frames: Frame[], fps: number, words: SpokenWord[]): Fault[] {
  const at = (i: number) => Math.round((i * 1000) / fps);
  const empty = runs(frames.map(isEmpty))
    .filter(([from, to]) => {
      const isEnd = to === frames.length;
      return to - from >= 2 && !(isEnd && at(to - from) <= FADE_OUT_MS);
    })
    .map(([from, to]): Fault => {
      const isHeard = words.some((w) => w.startMs < at(to) && w.endMs > at(from));
      const when = from ? `from ${span(at(from), at(to))}s` : `for the first ${sec(at(to))}s`;
      return {
        atMs: at(from),
        what: `There is no picture ${when}${isHeard ? ", while the voice goes on" : ""}.`,
        fix: "Make the clip before it longer, put another picture there, or cut that part out.",
        isSure: true,
      };
    });
  const still = runs(frames.map((frame, i) => i > 0 && frame.change <= SAME && !isEmpty(frame)))
    .map(([from, to]) => [from - 1, to] as const)
    .filter(([from, to]) => at(to - from) >= STILL_MS)
    .map(
      ([from, to]): Fault => ({
        atMs: at(from),
        what: `The picture stands still from ${span(at(from), at(to))}s.`,
        fix: "Give the clip a slow_zoom, or show a second picture halfway.",
        isSure: false,
      }),
    );
  return [...empty, ...still];
}

/** First and after the last of each row of true. */
export function runs(all: boolean[]): [number, number][] {
  const found: [number, number][] = [];
  for (const [i, is] of all.entries()) {
    if (!is) continue;
    const last = found.at(-1);
    if (last?.[1] === i) last[1]++;
    else found.push([i, i + 1]);
  }
  return found;
}

/** Decibels of each stretch of sound of `STEP_MS`. */
export const STEP_MS = 50;
export interface Loud {
  music: number[];
  /** Everything but the music. */
  rest: number[];
}
/** Quieter than this, a phone plays nothing. */
const SILENT_DB = -55;
const HOLE_MS = 1200;
const LATE_MS = 700;
/** Voice over music: what is asked for, and what is still let through. */
const WANTED_DB = 12;
const LEAST_DB = 7;
const VOICE_DB = -45;

export function loudIn(sound: Buffer, rate: number): number[] {
  const each = (rate * STEP_MS) / 1000;
  return Array.from({ length: Math.floor(sound.length / 2 / each) }, (_, step) => {
    let sum = 0;
    for (let i = step * each; i < (step + 1) * each; i++)
      sum += (sound.readInt16LE(i * 2) / 32768) ** 2;
    return 10 * Math.log10(sum / each + 1e-12);
  });
}

/** `voices`: when somebody speaks. */
export function soundFaults({ music, rest }: Loud, voices: Range[]): Fault[] {
  const faults: Fault[] = [];
  const loudest = Math.max(-99, ...music, ...rest);
  if (loudest < SILENT_DB) {
    const what = "The film has no sound at all.";
    const fix = "Unless the user wants it silent, add music with library_sound.";
    return [{ atMs: 0, what, fix, isSure: false }];
  }
  const isSilent = rest.map((db, i) => db < SILENT_DB && (music[i] ?? -99) < SILENT_DB);
  for (const [from, to] of runs(isSilent)) {
    const long = (to - from) * STEP_MS;
    if (long < (from ? HOLE_MS : LATE_MS)) continue;
    const [start, end] = [from * STEP_MS, to * STEP_MS];
    const isEnd = to === isSilent.length;
    faults.push({
      atMs: start,
      what: `Nothing is heard from ${span(start, end)}s.`,
      fix: isEnd
        ? "Let the music go on to the end, or end there."
        : "Cut the gap out, or put music under it.",
      isSure: false,
    });
  }
  const meanOf = (all: number[], ranges: Range[]) => {
    const power = ranges.flatMap(([a, b]) =>
      all
        .slice(Math.round(a / STEP_MS), Math.max(Math.round(b / STEP_MS), 1))
        .map((db) => 10 ** (db / 10)),
    );
    return power.length ? 10 * Math.log10(power.reduce((a, b) => a + b, 0) / power.length) : -99;
  };
  if (!voices.length) return faults;
  const [voice, under] = [meanOf(rest, voices), meanOf(music, voices)];
  if (voice < VOICE_DB) {
    const what = "The voice can hardly be heard.";
    const fix = "Raise the volume of its clips with change_clips, or look whether it is muted.";
    faults.push({ atMs: voices[0]![0], what, fix, isSure: true });
  } else if (under > SILENT_DB && voice - under < LEAST_DB) {
    const [over, less] = [Math.round(voice - under), Math.round(WANTED_DB - (voice - under))];
    faults.push({
      atMs: voices[0]![0],
      what:
        over > 0
          ? `The music is only ${over}dB under the voice, so words are hard to hear.`
          : "The music is louder than the voice.",
      fix: `sound with track "music" and volume_change_db ${-less}.`,
      isSure: true,
    });
  }
  return faults;
}

/** A recording that stops while its voice is still loud. For voices that nobody wrote down. */
export function brokenOff(
  doc: ProjectDoc,
  transcripts: Transcripts,
  rest: number[],
  named: Named,
): Fault[] {
  return soundRuns(doc).flatMap(({ clips }) => {
    const last = clips.at(-1)!;
    const track = doc.tracks.find((t) => t.clips.includes(last))!;
    if (track.role !== "voice" || transcripts.has(last.assetId)) return [];
    const plays = last.inMs + last.durationMs * last.speed;
    const file = doc.assets[last.assetId]?.durationMs ?? 0;
    const at = Math.floor(clipEnd(last) / STEP_MS);
    if (file - plays < 150 || Math.max(-99, ...rest.slice(at - 3, at)) < -30) return [];
    const what = `The voice of ${named(last)} is cut off while it still speaks.`;
    const fix = `change_clips ${named(last)} with trim_end -${sec(file - plays)}.`;
    return [{ atMs: clipEnd(last), what, fix, isSure: true }];
  });
}

/** When somebody speaks: words that are known, or else whole clips on a voice track. */
export function voiceRanges(doc: ProjectDoc, words: SpokenWord[]): Range[] {
  const known = new Set(words.map((w) => w.clipId));
  return [
    ...words.map((w): Range => [w.startMs, w.endMs]),
    ...doc.tracks
      .filter((t) => t.role === "voice" && !t.muted)
      .flatMap((t) =>
        t.clips
          .filter((c) => isSourced(c) && !c.muted && !known.has(c.id))
          .map((c): Range => [c.startMs, clipEnd(c)]),
      ),
  ];
}

/** What is said at a moment, cut to the words around it. */
export function saidAt(words: SpokenWord[], atMs: number): string {
  const phrase = phrases(words).find((p) => p.startMs - 400 <= atMs && p.endMs + 400 >= atMs);
  if (!phrase) return "";
  const near = phrase.words.filter((w) => w.endMs > atMs - 3000 && w.startMs < atMs + 3000);
  return near.map((w) => w.text).join(" ");
}
