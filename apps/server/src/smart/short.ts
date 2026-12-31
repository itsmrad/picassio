import {
  type CaptionStyle,
  type Cut,
  clipEnd,
  findCleanUp,
  isTall,
  mergeRanges,
  newId,
  type Op,
  PEAKS_PER_SECOND,
  type ProjectDoc,
  type Range,
  SAFE,
  type SpokenWord,
  safeCaptionY,
  TALL_SCRIPT,
  TextClip,
} from "@picassio/core";
import { animated } from "@picassio/render";
import { Draft } from "../agent/draft.ts";
import type { Look } from "./look.ts";

/** What makes a cut-out moment a short that can be posted: no dead air, and a line that says what it is. */

/** Longer pauses than this are cut down to `LEAVE_MS`. A breath stays, or it sounds rushed. */
export const PAUSE_MS = 650;
export const LEAVE_MS = 340;
/** Words fade away, but begin at once, so more of what stays is after the word: 240 ms, and 100 before. */
const LATER_MS = 70;

/** Says whether something goes on between two moments, although nobody speaks. */
export type Busy = (fromMs: number, toMs: number) => boolean;

/**
 * Takes out what is `gone` already, empty pauses, "um", and small words said twice by accident. A
 * sentence that is said again stays: speakers do that on purpose.
 */
export function tighten(
  doc: ProjectDoc,
  words: SpokenWord[],
  { gone = [], isBusy = () => false }: { gone?: Range[]; isBusy?: Busy } = {},
): Op[] {
  const staying = words.filter(
    (w) => !gone.some(([from, to]) => from <= w.startMs && w.endMs <= to),
  );
  const cuts = findCleanUp(doc, staying, {
    pausesOverMs: PAUSE_MS,
    leaveMs: LEAVE_MS,
    fillers: true,
    repeats: "stutters",
  }).filter(({ reason, startMs, endMs }) => {
    const isGone = gone.some(([from, to]) => from < endMs && startMs < to);
    return reason !== "pause" || isGone || !isBusy(startMs, endMs);
  });
  const ends = new Set(words.map(({ clipEndMs }) => clipEndMs));
  const later = ({ reason, startMs, endMs }: Cut) =>
    reason === "pause" && startMs > 0 && !ends.has(endMs) ? LATER_MS : 0;
  const draft = new Draft(doc);
  draft.removeTime(
    mergeRanges([
      ...gone,
      ...cuts.map((cut): Range => [cut.startMs + later(cut), cut.endMs + later(cut)]),
    ]),
  );
  return draft.ops;
}

/** Laughter, applause, and music are nearly as loud as the talk. A breath and a room are not. */
const LOUD = 0.2;
const LOUD_SHARE = 0.4;
/** Hands or things that are shown change at least this much of the picture. */
const MOVES = 0.04;
/** A large face changes more than that by breathing, so it has to do much more than it usually does. */
const MORE_THAN_USUAL = 2;

/** Where a file is loud. Without a waveform nobody knows, so nowhere. */
export function loudIn(peaks: Uint8Array | undefined): Busy {
  if (!peaks?.length) return () => false;
  // How loud people talk in it: louder than nine tenths of it.
  const talk = peaks.toSorted()[Math.floor(peaks.length * 0.9)]!;
  const bucket = (ms: number) => Math.round((ms / 1000) * PEAKS_PER_SECOND);
  return (fromMs, toMs) => {
    const part = peaks.subarray(bucket(fromMs), bucket(toMs));
    const loud = part.reduce((count, peak) => count + Number(peak > talk * LOUD), 0);
    return part.length > 0 && loud / part.length >= LOUD_SHARE;
  };
}

/** Where something is shown. A cut to another picture is one moment, and does not count. */
export function movingIn({ sights }: Look): Busy {
  const people = sights.filter(({ faces }) => faces.length).map(({ moved = 0 }) => moved);
  const usual = people.sort((a, b) => a - b)[people.length >> 1] ?? 0;
  const least = Math.max(MOVES, usual * MORE_THAN_USUAL);
  return (fromMs, toMs) => {
    const part = sights.filter(({ atMs }) => atMs >= fromMs && atMs < toMs);
    const moving = part.filter(({ moved = 0, faces }) => moved >= (faces.length ? least : MOVES));
    return moving.length > 0 && moving.length >= part.length / 2;
  };
}

const TITLE_MS = 4000;
const TITLE_SIZE = 0.034;
const LINE = 1.2;
const LETTERS_PER_LINE = 22;

/** The title over the first seconds, where it hides no face and does not touch the `captions`. */
export function titleOps(doc: ProjectDoc, title: string, look: Look, captions?: Range): Op[] {
  const main = doc.tracks.find((t) => t.role === "main")!.clips;
  const durationMs = Math.min(TITLE_MS, clipEnd(main.at(-1)!));
  const size = isTall(doc.canvas) ? TITLE_SIZE : TITLE_SIZE * 1.6;
  const lines = Math.min(3, Math.ceil(title.length / LETTERS_PER_LINE));
  const height = size * (LINE * lines + 0.8);
  const draft = new Draft(doc);
  const track = draft.trackFor("overlay", 0, durationMs);
  const clip = TextClip.parse({
    type: "text",
    id: newId("clip"),
    name: "Title",
    startMs: 0,
    durationMs,
    text: title,
    transform: { x: 0.5, y: titlePlace(headsIn(doc, look, durationMs), height, captions) },
    style: {
      size,
      weight: 800,
      color: "#111111",
      lineHeight: LINE,
      maxWidth: SAFE.right - SAFE.left - 0.1,
      background: { color: "#ffffff", padding: 0.4, radius: 0.3 },
    },
    animateIn: "pop",
    animateOut: "fade",
  });
  draft.do({ type: "clip.add", trackId: track.id, clip });
  return draft.ops;
}

/** From hair to chin, as fractions of the frame's height. */
type Head = Range;

/** The heads that are seen in the first part of the video, at every moment that was looked at. */
export function headsIn(doc: ProjectDoc, look: Look, untilMs: number): Head[] {
  const main = doc.tracks.find((t) => t.role === "main")!;
  const frame = doc.canvas.width / doc.canvas.height;
  return main.clips.flatMap((clip): Head[] => {
    const asset = clip.type === "video" ? doc.assets[clip.assetId] : undefined;
    if (clip.type !== "video" || clip.startMs >= untilMs || !asset?.width || !asset.height) {
      return [];
    }
    const { transform, inMs, speed, startMs, offsetMs } = clip;
    // The picture as fractions of the frame, before it is scaled.
    const shape = asset.width / asset.height / frame;
    const covers = transform.fit === "cover" ? Math.max(1, shape) : Math.min(1, shape);
    const until = Math.min(untilMs, clipEnd(clip));
    return look.sights.flatMap(({ atMs, faces }) => {
      const at = startMs + (atMs - inMs) / speed;
      if (at < startMs || at >= until) return [];
      const now = (prop: "x" | "y" | "scale") => animated(transform, prop, offsetMs + at - startMs);
      const wide = covers * now("scale");
      const high = wide / shape;
      return faces
        .filter((f) => Math.abs(now("x") - 0.5 + (f.x - 0.5) * wide) < 0.5)
        .map((f): Head => {
          const middle = now("y") + (f.y - 0.5) * high;
          // A found face reaches from the eyebrows to the chin.
          return [middle - 0.75 * f.h * high, middle + 0.55 * f.h * high];
        });
    });
  });
}

/** The band that the captions stand in, two lines of them. */
export function captionBand({ y, text }: Pick<CaptionStyle, "y" | "text">): Range {
  const half = text.size * (text.lineHeight * TALL_SCRIPT + (text.background?.padding ?? 0));
  return [y - half, y + half];
}

const STEP = 0.02;

/** The height for the captions that hides the fewest heads, as near as can be to where they are. */
export function captionPlace(style: Pick<CaptionStyle, "y" | "text">, heads: Head[]): number {
  const [from, to] = captionBand(style);
  const places = [style.y];
  for (let away = STEP; away < SAFE.bottom - SAFE.top; away += STEP) {
    for (const y of [style.y + away, style.y - away]) {
      if (safeCaptionY({ ...style, y }) === Math.round(y * 1000) / 1000) places.push(y);
    }
  }
  return Math.round(quietest(places, heads, to - from) * 1000) / 1000;
}

/** The middle of the title: at the top if it can be, else under the chin. */
export function titlePlace(heads: Head[], height: number, captions?: Range): number {
  const places: number[] = [];
  for (let y = SAFE.top + height / 2; y < SAFE.bottom - height / 2; y += STEP) places.push(y);
  const touches = (y: number) =>
    captions && captions[0] < y + height / 2 && captions[1] > y - height / 2;
  const free = places.filter((y) => !touches(y));
  return quietest(free.length ? free : places, heads, height);
}

/** The first of the places where a band this high hides the fewest heads. */
function quietest(places: number[], heads: Head[], height: number): number {
  const hidden = (y: number) =>
    heads.filter(([from, to]) => from < y + height / 2 && to > y - height / 2).length;
  return places.reduce((best, y) => (hidden(y) < hidden(best) ? y : best));
}
