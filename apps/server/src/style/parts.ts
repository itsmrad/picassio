import type { Clip, ProjectDoc, SpokenWord, Track } from "@picassio/core";
import { distance } from "./distance.ts";
import type { FieldKey, StyleValues } from "./fields.ts";
import { graded, type PictureLook } from "./grade.ts";
import { captionValues } from "./make.ts";
import { median, quantile, round } from "./measure/numbers.ts";

/** The parts of an edit a style can change, and how close a project is to the style in each. */

export const PARTS = [
  "pauses",
  "shots",
  "transitions",
  "color",
  "captions",
  "titles",
  "music",
] as const;
export type Part = (typeof PARTS)[number];

interface About {
  name: string;
  /** Without all of these, or one where `one` is set, there is nothing to go by. */
  needs: FieldKey[];
  one?: true;
  /** What tells whether a video came closer. */
  shows: FieldKey[];
  /** In finished films this was wrong too often, or never tried. So nobody is told "closer". */
  unproven?: true;
}
export const ABOUT: Record<Part, About> = {
  pauses: {
    name: "Pauses",
    needs: ["voice.pauseMs"],
    shows: ["voice.pauseMs", "voice.longPauseMs", "voice.share"],
  },
  shots: {
    name: "Shots and zooms",
    needs: ["pace.shotMs"],
    shows: [
      ...(["pace.shotMs", "pace.longShotMs", "pace.variety", "pace.curve", "cuts.jump"] as const),
      ...(["zoom.punchesPerMin", "zoom.driftShare", "zoom.drift"] as const),
    ],
    unproven: true,
  },
  transitions: {
    name: "Transitions",
    needs: ["cuts.mix"],
    shows: ["cuts.mix", "cuts.transitionMs"],
  },
  color: {
    name: "Colours",
    needs: ["look.kind", "color.brightness", "color.saturation"],
    shows: ["color.brightness", "color.contrast", "color.saturation", "color.warmth"],
  },
  captions: {
    name: "Captions",
    needs: ["captions.on"],
    shows: [
      ...(["captions.on", "captions.y", "captions.size", "captions.color"] as const),
      ...(["captions.outline", "captions.box", "captions.uppercase"] as const),
      ...(["captions.wordsPerCue", "captions.highlight", "captions.animation"] as const),
    ],
  },
  titles: {
    name: "Titles",
    needs: ["color.palette", "text.face"],
    one: true,
    shows: ["text.size"],
    unproven: true,
  },
  music: {
    name: "Music level",
    needs: ["music.on", "music.underVoiceDb"],
    shows: ["music.on", "music.underVoiceDb", "music.duckDb"],
  },
};

export interface PartState {
  part: Part;
  name: string;
  /** Whether the style says enough about it to change a project. */
  ready: boolean;
  why: string | null;
}

/** Which parts a style can change. `guesses` are values too uncertain to act on. */
export const partsOf = (values: StyleValues, guesses: StyleValues): PartState[] =>
  PARTS.map((part) => {
    const { name, needs, one } = ABOUT[part];
    const missing = needs.every((key) => values[key] === undefined);
    const guessed = needs.some((key) => values[key] === undefined && guesses[key] !== undefined);
    const unclear = guessed && (missing || !one);
    const why = unclear
      ? "The videos do not show this clearly."
      : missing
        ? "This style does not say anything about it yet."
        : null;
    return { part, name, ready: !why, why };
  });

/** What an edit did for one part. */
export interface PartReport {
  part: Part;
  name: string;
  /** "changed" does not say whether it came closer. "left" was not changed, for the reason in `why`. */
  result: "closer" | "changed" | "same" | "left";
  why: string | null;
  /** What was done, when the result alone does not tell. */
  done: string | null;
  /** Distance to the style by the project's settings, 0 to 1. Null when that does not tell. */
  before: number | null;
  after: number | null;
}

/** How far values are from a style in one part, or null when they do not tell. Can pass 1. */
export function partDistance(part: Part, style: StyleValues, now: StyleValues): number | null {
  const { fields, total } = distance(style, now, ABOUT[part].shows, 4);
  return fields.length ? total : null;
}

interface Known {
  words: SpokenWord[];
  looks?: Map<string, PictureLook>;
  levels?: Map<string, number>;
}

/** Reads the values of a style back from a project, as far as its settings show them. */
export function readProject(doc: ProjectDoc, style: StyleValues, known: Known): StyleValues {
  const main = doc.tracks.filter((t) => t.role === "main").flatMap((t) => t.clips);
  return {
    ...readPauses(known.words),
    ...readShots(main),
    ...readTransitions(main),
    ...readColors(main, known.looks),
    ...readCaptions(doc, style),
    ...readMusic(doc, known),
  };
}

function readPauses(words: SpokenWord[]): StyleValues {
  const pauses = words
    .slice(1)
    .map((w, i) => w.startMs - words[i]!.endMs)
    .filter((ms) => ms >= 150);
  if (pauses.length < 2) return {};
  return { "voice.pauseMs": median(pauses), "voice.longPauseMs": quantile(pauses, 0.9) };
}

const isPicture = (clip: Clip) => clip.type === "video" || clip.type === "image";
const scaleOf = (clip: Clip) => ("transform" in clip ? clip.transform.scale : 1);

/** One take that goes on after a cut, perhaps with a piece taken out. */
export const sameTake = (before: Clip, after: Clip) =>
  before.type === "video" &&
  after.type === "video" &&
  before.assetId === after.assetId &&
  after.inMs >= before.inMs &&
  after.inMs - (before.inMs + before.durationMs * before.speed) < 5000;

function readShots(clips: Clip[]): StyleValues {
  const shots = clips.filter(isPicture);
  if (!shots.length) return {};
  const lengths = shots.map((s) => s.durationMs);
  const total = lengths.reduce((a, b) => a + b, 0);
  const jumps = shots.slice(1).filter((s, i) => sameTake(shots[i]!, s));
  const punches = shots
    .slice(1)
    .filter((s, i) => sameTake(shots[i]!, s) && scaleOf(s) > scaleOf(shots[i]!) * 1.05);
  const drifts = shots.flatMap((s) => {
    const keys = "transform" in s ? (s.transform.keyframes.scale ?? []) : [];
    const [from, to] = [keys[0], keys.at(-1)];
    if (!from || !to || to.atMs - from.atMs < 500 || from.value === to.value) return [];
    return [((to.value / from.value) ** (1000 / (to.atMs - from.atMs)) - 1) * 100];
  });
  return {
    "pace.shotMs": median(lengths),
    "pace.longShotMs": quantile(lengths, 0.9),
    "zoom.punchesPerMin": (punches.length * 60_000) / total,
    "zoom.driftShare": drifts.length / shots.length,
    ...(drifts.length && { "zoom.drift": median(drifts) }),
    ...(shots.length > 1 && { "cuts.jump": jumps.length / (shots.length - 1) }),
  };
}

function readTransitions(clips: Clip[]): StyleValues {
  const mix: Record<string, number> = {};
  const lengths: number[] = [];
  const cuts = clips.slice(1);
  for (const clip of cuts) {
    const opens = "transitionIn" in clip ? clip.transitionIn : null;
    const kind = opens?.type ?? "cut";
    mix[kind] = (mix[kind] ?? 0) + 1 / cuts.length;
    if (opens) lengths.push(opens.durationMs);
  }
  if (!cuts.length) return {};
  return { "cuts.mix": mix, ...(lengths.length && { "cuts.transitionMs": median(lengths) }) };
}

function readColors(clips: Clip[], looks?: Map<string, PictureLook>): StyleValues {
  const seen = clips.flatMap((clip) => {
    const look = "assetId" in clip && looks?.get(clip.assetId);
    return look && "color" in clip ? [graded(look, clip.color)] : [];
  });
  if (!seen.length) return {};
  const usual = (key: keyof PictureLook) => round(median(seen.map((s) => s[key])));
  return {
    "color.brightness": usual("brightness"),
    "color.contrast": usual("contrast"),
    "color.saturation": usual("saturation"),
    "color.warmth": usual("warmth"),
  };
}

function readCaptions(doc: ProjectDoc, style: StyleValues): StyleValues {
  const track = doc.tracks.find((t) => t.role === "captions" && !t.hidden && t.clips.length);
  if (!track) return { "captions.on": false };
  const settings = track.captionStyle;
  return { "captions.on": true, ...(settings && captionValues(settings, style, doc.canvas)) };
}

function readMusic(doc: ProjectDoc, { words, levels }: Known): StyleValues {
  const track = doc.tracks.find((t) => t.role === "music" && !t.muted && t.clips.length);
  if (!track) return { "music.on": false };
  const { enabled, amountDb } = doc.audio.ducking;
  const [voice, music] = [
    usualLevel(doc, words, ["voice", "main"], levels),
    usualLevel(doc, words, ["music"], levels, track),
  ];
  const dip = enabled ? -amountDb : 0;
  return {
    "music.on": true,
    "music.duckDb": dip,
    ...(voice !== null &&
      music !== null && { "music.underVoiceDb": Math.max(0, voice - music - track.gainDb + dip) }),
  };
}

/** Level in dB of the clips on these tracks. Clips in which somebody speaks count first. */
export function usualLevel(
  doc: ProjectDoc,
  words: SpokenWord[],
  roles: Track["role"][],
  levels = new Map<string, number>(),
  only?: Track,
): number | null {
  const said = new Set(words.map((w) => w.clipId));
  for (const role of roles) {
    const speaks = role !== "music" && said.size > 0;
    const found = doc.tracks
      .filter((t) => t.role === role && !t.muted && (!only || t.id === only.id))
      .flatMap((t) =>
        t.clips.flatMap((clip) => {
          if ((clip.type !== "audio" && clip.type !== "video") || clip.muted) return [];
          if (speaks && !said.has(clip.id)) return [];
          const level = levels.get(clip.assetId);
          // The music track's own gain is what gets set, so it does not count.
          return level === undefined ? [] : [level + clip.gainDb + (only ? 0 : t.gainDb)];
        }),
      );
    if (found.length) return median(found);
  }
  return null;
}
