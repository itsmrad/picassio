import type { TranscriptWord } from "@picassio/core";
import { AppError } from "../errors.ts";
import { PermanentError } from "../jobs/queue.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import { type CutKind, FIELD_KEYS, FIELDS, type Measures, measure } from "./fields.ts";
import { breathe, eachCalmly } from "./measure/breathe.ts";
import { readCaptions } from "./measure/captions.ts";
import { type ColorStats, readColor } from "./measure/color.ts";
import { type Cut, type CutScan, findCuts } from "./measure/cuts.ts";
import { combineDrawings, readDrawing } from "./measure/drawing.ts";
import type { Look } from "./measure/look.ts";
import { drawingsPerSecond, FASTEST_ZOOM, readMotion, type ShotMotion } from "./measure/motion.ts";
import { clamp, mean, median, mostCommon, quantile, round } from "./measure/numbers.ts";
import { planSpans, type Scan, scan, type VideoShape } from "./measure/scan.ts";
import { readSound, type SoundStats } from "./measure/sound.ts";
import { contactSheet, takeStills, thumbnails } from "./measure/stills.ts";
import {
  LONGEST_RECIPE_MS,
  numberShots,
  type RecipeFacts,
  type RecipeMaterial,
  type ShotPicture,
  takeSheets,
} from "./read-recipe.ts";
import type { Recipe } from "./recipe.ts";

/** Raise this when a measurement changes, so that saved results are made again. */
export const ANALYSER_VERSION = 3;

export interface Analysis {
  version: number;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  shots: Array<{ startMs: number; endMs: number; opensWith: string }>;
  measures: Measures;
  /** Small pictures for the times that evidence points to. */
  thumbnails: Array<{ atMs: number; jpeg: string }>;
  /** Whether the vision model described it. */
  looked: boolean;
  /** What could not be measured, in words for the user. */
  notes: string[];
  /** Kept until a model has described it, so that it can be asked again without the video. */
  unseen?: About & { jpeg: string };
  /** What kind of video it is, when that was asked for. The person may have corrected it. */
  recipe?: Recipe;
  /** A small picture of each shot of the recipe. */
  shotPictures?: ShotPicture[];
  /** The same as `unseen`, for the recipe. */
  unread?: RecipeMaterial;
}

/** What a model is told about a sheet of pictures. */
export interface About {
  times: number[];
  durationMs: number;
  transcript: string | null;
}

interface Options {
  ffmpeg: Ffmpeg;
  signal?: AbortSignal;
  progress?: (fraction: number) => void;
  /** Speech with times. Without it, speech is guessed from loudness. */
  transcribe?: (path: string) => Promise<TranscriptWord[]>;
  /** One look at a sheet of pictures by a vision model. Left out: only plain measurements. */
  look?: (sheet: Buffer, about: About) => Promise<Look>;
  /** Makes a recipe of what was measured and of pictures of every shot. Left out: no recipe. */
  recipe?: (material: RecipeMaterial) => Promise<Recipe>;
  /** What the words of `transcribe` are in. Asked after it. */
  language?: () => { code: string; guessed: boolean };
}

export const LONGEST_MS = 60 * 60_000;
const STILLS = 16;
const NOT_READ = "The shots could not be described, so there is no recipe yet.";
const NOT_DESCRIBED = "The pictures could not be described, so layout and story were left out.";

/** Such as a missing key, with what to do about it. */
const withReason = (note: string, error: unknown) =>
  error instanceof AppError ? `${note} ${error.message}` : note;

export async function analyse(path: string, options: Options): Promise<Analysis> {
  const { ffmpeg, signal } = options;
  const notes: string[] = [];
  const file = await ffmpeg.probe(path, { signal });
  if (file.kind !== "video" || !file.video)
    throw new PermanentError("This file has no video in it.");
  const info: VideoShape = { ...file.video, durationMs: file.durationMs };
  if (info.durationMs < 1000)
    throw new PermanentError("This video is too short. Use at least one second.");
  if (info.durationMs > LONGEST_MS)
    throw new PermanentError("This video is too long. Use up to one hour.");

  const spans = planSpans(info.durationMs);
  let done = 0;
  const seeing = Promise.all(
    spans.map(async (span) => {
      const result = await scan(ffmpeg, path, info, span, signal);
      options.progress?.((++done / spans.length) * 0.7);
      return result;
    }),
  );
  const hearing = file.audio ? hear(path, options, notes) : Promise.resolve(null);
  const [scans, heard] = await Promise.all([seeing, hearing]);
  if (!heard) notes.push("This video has no sound, so voice and music were not measured.");
  if (spans.length > 1) notes.push("Long video: the opening and seven other parts were measured.");

  const cutScans: CutScan[] = [];
  const shots: Shot[] = [];
  for (const s of scans) {
    const found = await findCuts(s);
    cutScans.push(found);
    shots.push(...(await listShots(s, found.cuts)));
  }
  const times = stillTimes(info, shots);
  const stills = await takeStills(ffmpeg, path, info, times, signal);
  const drawings = combineDrawings(await eachCalmly(stills, readDrawing));
  options.progress?.(0.85);

  const totalMs = scans.reduce((t, s) => t + (s.frames * 1000) / s.fps, 0);
  const cuts = cutScans.flatMap((c) => c.cuts);
  await breathe();
  const color = readColor(
    scans.flatMap((s) => s.colors),
    scans[0]!.colorSize,
  );
  await breathe();
  const measures: Measures = {
    "format.aspect": measure(nameAspect(info), 1),
    ...pace(shots, cuts, info.durationMs),
    ...camera(shots, cuts, totalMs),
    ...readCaptions(scans, { totalMs }),
    ...colors(color, drawings.grain),
    ...sound(heard?.stats ?? null, cuts),
    ...drawn(drawings, scans, cutScans, shots),
  };
  hook(measures, cuts, heard?.stats ?? null);
  effects(measures);

  const reading = options.recipe
    ? read(path, info, options.recipe, options, notes, {
        ...{ shots, words: heard?.words ?? null, stats: heard?.stats ?? null, measures },
      })
    : null;
  // Waited for below. Until then, a failure must not stop the server.
  reading?.catch(() => {});
  let looked = false;
  let unseen: Analysis["unseen"];
  if (options.look && stills.length) {
    try {
      const sheet = await contactSheet(ffmpeg, stills, signal);
      const about: About = {
        times: stills.map((s) => s.atMs),
        durationMs: info.durationMs,
        transcript: heard?.words?.map((w) => w.text).join(" ") ?? null,
      };
      unseen = { ...about, jpeg: sheet.toString("base64") };
      addLook(measures, await options.look(sheet, about), about.transcript !== null);
      looked = true;
    } catch (error) {
      if (signal?.aborted) throw error;
      notes.push(withReason(NOT_DESCRIBED, error));
    }
  }
  const recipe = await reading;
  options.progress?.(0.97);
  return {
    version: ANALYSER_VERSION,
    durationMs: info.durationMs,
    width: info.width,
    height: info.height,
    fps: round(info.fps, 2),
    shots: shots.map(({ startMs, endMs, opensWith }) => ({ startMs, endMs, opensWith })),
    measures: tidy(measures),
    thumbnails: await thumbnails(ffmpeg, stills, signal),
    looked,
    notes,
    ...(!looked && unseen && { unseen }),
    ...recipe,
  };
}

/** Adds what a model saw later to what was measured before. */
export function describe({ unseen, ...analysis }: Analysis, look: Look): Analysis {
  const measures = { ...analysis.measures };
  addLook(measures, look, unseen?.transcript != null);
  return {
    ...analysis,
    measures: tidy(measures),
    looked: true,
    notes: analysis.notes.filter((note) => !note.startsWith(NOT_DESCRIBED)),
  };
}

/** Adds a recipe that was read later. */
export const withRecipe = ({ unread: _, ...analysis }: Analysis, recipe: Recipe): Analysis => ({
  ...analysis,
  recipe,
  notes: analysis.notes.filter((note) => !note.startsWith(NOT_READ)),
});

async function read(
  path: string,
  info: VideoShape,
  makeRecipe: NonNullable<Options["recipe"]>,
  { ffmpeg, signal, language }: Options,
  notes: string[],
  found: {
    shots: Shot[];
    words: TranscriptWord[] | null;
    stats: SoundStats | null;
    measures: Measures;
  },
): Promise<Pick<Analysis, "recipe" | "shotPictures" | "unread">> {
  if (info.durationMs > LONGEST_RECIPE_MS) {
    notes.push(`There is no recipe: use a video of up to ${LONGEST_RECIPE_MS / 60_000} minutes.`);
    return {};
  }
  const { words, stats, measures } = found;
  const durationMs = Math.round(info.durationMs);
  const shots = numberShots(
    found.shots
      .filter(({ startMs }) => startMs < durationMs)
      .map(({ startMs, endMs, opensWith, motion }) => ({
        startMs,
        // The last frame can end after the length that the file says.
        endMs: Math.min(endMs, durationMs),
        into: opensWith === "start" ? "cut" : (opensWith as CutKind),
        camera: inWords(motion),
      })),
  );
  if (shots.at(-1)!.endMs < found.shots.at(-1)!.startMs) {
    notes.push(
      `This video has ${found.shots.length} shots. Only the first ${shots.length} are in the recipe.`,
    );
  }
  const spoken = language?.();
  const facts: RecipeFacts = {
    ...{ aspect: nameAspect(info), durationMs, shots },
    // A video without sound has no words, which is known. A failure to listen is not.
    words: stats ? words : [],
    ...{ language: spoken?.code ?? "", languageGuessed: spoken?.guessed ?? false },
    wordsPerMin: stats?.speech.exact ? stats.speech.wordsPerMin : null,
    music: {
      present: stats?.music.on ?? false,
      sure: measures["music.on"]?.confidence ?? 0.9,
      bpm: (measures["music.bpm"]?.confidence ?? 0) >= 0.45 ? measures["music.bpm"]!.value : null,
    },
  };
  const { sheets, pictures } = await takeSheets(ffmpeg, path, info, shots, signal);
  const material = { facts, sheets };
  try {
    return { recipe: await makeRecipe(material), shotPictures: pictures };
  } catch (error) {
    if (signal?.aborted) throw error;
    notes.push(withReason(NOT_READ, error));
    return { unread: material, shotPictures: pictures };
  }
}

function inWords({ kind, drift, punches, followed }: ShotMotion): string {
  if (followed < 0.3) return "could not be followed";
  const zoom = drift
    ? `slowly ${drift > 0 ? "closer" : "further away"}, ${Math.abs(round(drift, 1))}% each second`
    : "";
  const quick = punches.length ? `${punches.length} quick zooms` : "";
  return [zoom || (kind === "zoom" ? "zoom" : kind), quick].filter(Boolean).join(", ");
}

async function hear(path: string, { ffmpeg, transcribe, signal }: Options, notes: string[]) {
  let words: TranscriptWord[] | null = null;
  try {
    words = (await transcribe?.(path)) ?? null;
  } catch (error) {
    if (signal?.aborted) throw error;
    notes.push("The speech could not be written down, so its rhythm was guessed from the sound.");
  }
  return { words, stats: await readSound(ffmpeg, path, words, signal) };
}

// Shots ---------------------------------------------------------------------------------------

interface Shot {
  startMs: number;
  endMs: number;
  opensWith: string;
  /** false when the reading window cut the shot off, so its length is unknown. */
  whole: boolean;
  motion: ShotMotion;
}

async function listShots(s: Scan, cuts: Cut[]): Promise<Shot[]> {
  const toMs = (frame: number) => Math.round(s.startMs + (frame * 1000) / s.fps);
  const frames = [0, ...cuts.map((c) => c.frame), s.frames];
  return eachCalmly(frames.slice(0, -1), async (from, i) => {
    const to = frames[i + 1]!;
    // Movement during a transition belongs to neither shot.
    const half = (n: number) => Math.ceil((((cuts[n]?.durationMs ?? 0) / 1000) * s.fps) / 2);
    return {
      startMs: toMs(from),
      endMs: toMs(to),
      opensWith: i === 0 ? "start" : cuts[i - 1]!.kind,
      whole: (i > 0 || s.startMs === 0) && i < frames.length - 2,
      motion: await readMotion(s, from + (i ? half(i - 1) : 0), to - half(i)),
    };
  });
}

function pace(shots: Shot[], cuts: Cut[], durationMs: number): Measures {
  const whole = shots.filter((s) => s.whole);
  const counted = whole.length >= 2 ? whole : shots;
  const lengths = counted.map((s) => s.endMs - s.startMs);
  const typical = median(lengths);
  const sure = clamp(0.4 + cuts.length / 25, 0, 0.95);
  const where = counted.slice(0, 5).map((s) => ({ atMs: s.startMs }));
  const curve = Array.from({ length: 10 }, (_, i) => {
    const at = ((i + 0.5) / 10) * durationMs;
    const around = shots.filter(
      (s) => s.endMs > at - durationMs / 10 && s.startMs < at + durationMs / 10,
    );
    return round(clamp(mean(around.map((s) => s.endMs - s.startMs)) / typical || 1, 0.1, 5), 2);
  });
  const kinds = new Map<string, number>();
  for (const cut of cuts) kinds.set(cut.kind, (kinds.get(cut.kind) ?? 0) + 1 / cuts.length);
  const gradual = cuts.filter((c) => c.kind !== "cut");
  // A hard cut is what everybody does. A fade was chosen, so a few of them already say a lot.
  const chosen = clamp(0.3 + (cuts.length + 2 * gradual.length) / 25, 0, 0.85);
  return {
    "pace.shotMs": measure(typical, sure, where),
    "pace.longShotMs": measure(quantile(lengths, 0.9), sure * 0.9),
    "pace.variety": measure(spread(lengths), sure * 0.8),
    "pace.curve": measure(curve, cuts.length > 12 ? 0.7 : 0.3),
    ...(cuts.length && {
      "cuts.mix": measure(
        Object.fromEntries([...kinds].map(([k, v]) => [k, round(v)])),
        chosen,
        (gradual.length ? gradual : cuts).map(({ atMs, kind }) => ({ atMs, note: kind })),
      ),
      "cuts.jump": measure(cuts.filter((c) => c.jump).length / cuts.length, sure * 0.8),
    }),
    ...(gradual.length && {
      "cuts.transitionMs": measure(median(gradual.map((c) => c.durationMs)), 0.6),
    }),
  };
}

const spread = (list: number[]) => {
  const m = mean(list);
  return m ? Math.sqrt(mean(list.map((x) => (x - m) ** 2))) / m : 0;
};

function camera(shots: Shot[], cuts: Cut[], totalMs: number): Measures {
  const onCuts = cuts
    .filter((c) => c.punch !== null && c.punch > 1)
    .map((c) => ({ atMs: c.atMs, scale: c.punch! }));
  const inside = shots.flatMap((s) => s.motion.punches).filter((p) => p.scale > 1);
  const punches = [...onCuts, ...inside];
  const drifting = shots.filter(
    ({ motion }) => motion.drift !== 0 && Math.abs(motion.drift) <= FASTEST_ZOOM,
  );
  const longEnough = shots.filter((s) => s.endMs - s.startMs > 600);
  const total = longEnough.reduce((t, s) => t + s.endMs - s.startMs, 0) || 1;
  const mix: Partial<Record<ShotMotion["kind"], number>> = {};
  for (const s of longEnough) {
    mix[s.motion.kind] = round((mix[s.motion.kind] ?? 0) + (s.endMs - s.startMs) / total);
  }
  const followed = mean(longEnough.map((s) => s.motion.followed));
  const easing = mostCommon(
    shots.flatMap((s) => s.motion.punches).flatMap((p) => (p.easing ? [p.easing] : [])),
  );
  const seen = punches.map((p) => ({ atMs: p.atMs, note: `${p.scale.toFixed(2)}x` }));
  return {
    "zoom.punchesPerMin": measure((punches.length * 60_000) / totalMs, 0.75, seen),
    ...(punches.length && {
      "zoom.punchScale": measure(clamp(median(punches.map((p) => p.scale)), 1, 4), 0.7, seen),
    }),
    "zoom.driftShare": measure(drifting.length / shots.length, 0.4 + followed * 0.4),
    ...(drifting.length && {
      "zoom.drift": measure(
        clamp(median(drifting.map((s) => s.motion.drift)), -50, 50),
        0.4 + followed * 0.4,
        drifting.map((s) => ({ atMs: s.startMs })),
      ),
    }),
    ...(longEnough.length && { "camera.mix": measure(mix, 0.3 + followed * 0.4) }),
    ...(easing && { "look.easing": measure(easing.value, 0.4 * easing.share) }),
  };
}

// Pictures ------------------------------------------------------------------------------------

function stillTimes(info: VideoShape, shots: Shot[]): number[] {
  const last = info.durationMs - 120;
  const opening = [100, 1000, 2000, 3000];
  const middles = shots.map((s) => Math.round((s.startMs + s.endMs) / 2));
  const room = STILLS - opening.length;
  const chosen =
    middles.length <= room
      ? [
          ...middles,
          ...Array.from({ length: room - middles.length }, (_, i) =>
            Math.round(((i + 0.5) / (room - middles.length)) * info.durationMs),
          ),
        ]
      : Array.from(
          { length: room },
          (_, i) => middles[Math.floor(((i + 0.5) * middles.length) / room)]!,
        );
  return [...opening, ...chosen].filter((t) => t >= 0 && t < last);
}

function colors(c: ColorStats, grain: number): Measures {
  const sure = 0.6 + 0.35 * c.steadiness;
  return {
    "color.palette": measure(c.palette, 0.85),
    "color.brightness": measure(c.brightness, sure),
    "color.contrast": measure(c.contrast, sure),
    "color.saturation": measure(c.saturation, sure),
    "color.warmth": measure(clamp(c.warmth, -1, 1), sure),
    "color.grain": measure(grain, 0.4),
    "color.vignette": measure(c.vignette, 0.3),
  };
}

function drawn(
  d: ReturnType<typeof combineDrawings>,
  scans: Scan[],
  cutScans: CutScan[],
  shots: Shot[],
): Measures {
  const holds = scans
    .map((s, i) => drawingsPerSecond(s, cutScans[i]!.change))
    .filter((h) => h !== null);
  const held = holds.length ? median(holds.map((h) => h.value)) : null;
  const fps = scans[0]!.fps;
  // Said only when it is clear: a filmed style taken for a drawn one loses its colours. Drawings are
  // painted in a few even colours, and often stay for more than one frame.
  const score = 2.5 * (d.painted - 0.3) + (held && held < fps * 0.7 ? 0.35 : 0);
  const animated = score > 0;
  const kind = measure<"animated" | "filmed">(
    animated ? "animated" : "filmed",
    // Drawings with a lot of texture measure like film, so film is never certain.
    clamp(0.35 + Math.abs(score) * 0.5, 0, animated ? 0.8 : 0.6),
    shots.slice(0, 3).map((s) => ({ atMs: s.startMs })),
  );
  if (!animated) return { "look.kind": kind };
  return {
    "look.kind": kind,
    "look.fill": measure(d.flat > 0.5 ? "flat" : d.gradient > 0.35 ? "gradient" : "textured", 0.5),
    "look.background": measure(
      d.busyEdges < 0.05 ? "plain" : d.busyEdges < 0.3 ? "simple" : "detailed",
      0.55,
    ),
    ...(d.lineWeight !== null && d.linedShare > 0.4
      ? {
          "look.lineWeight": measure(d.lineWeight, 0.4 + d.linedShare * 0.4),
          ...(d.lineColor && { "look.lineColor": measure(d.lineColor, 0.6) }),
        }
      : { "look.lineWeight": measure(0, 0.5) }),
    ...(held && {
      "look.drawingsPerSecond": measure(held, 0.3 + 0.5 * mean(holds.map((h) => h.agreement))),
    }),
  };
}

// Sound ---------------------------------------------------------------------------------------

const ON_BEAT_MS = 75;

function sound(heard: SoundStats | null, cuts: Cut[]): Measures {
  if (!heard) return { "music.on": measure(false, 0.9), "voice.share": measure(0, 0.9) };
  const { speech, music } = heard;
  // Without a transcript, singing passes for speech. With no music there is nothing to mistake.
  const trust = speech.exact ? 0.9 : music.on ? 0.35 : 0.6;
  const optional = <K extends keyof Measures>(key: K, value: number | null, sure: number) =>
    value === null ? {} : { [key]: measure(value, sure) };
  const result: Measures = {
    "sound.loudness": measure(heard.loudness, 0.95),
    "sound.range": measure(heard.range, 0.9),
    "voice.share": measure(speech.share, trust),
    ...optional("voice.wordsPerMin", speech.wordsPerMin, trust),
    ...optional("voice.pauseMs", speech.pauseMs, trust * 0.9),
    ...optional("voice.longPauseMs", speech.longPauseMs, trust * 0.8),
    "music.on": measure(music.on, music.sure),
    ...optional(
      "music.bpm",
      music.bpm && clamp(music.bpm, 40, 220),
      (0.35 + music.beat) * (0.4 + 0.6 * music.bpmSure),
    ),
    ...optional("music.underVoiceDb", music.underVoiceDb, trust * 0.75),
    ...optional("music.duckDb", music.duckDb, trust * 0.6),
  };
  if (cuts.length >= 4) {
    const hits = cuts.filter((c) => heard.hitAt(c.atMs));
    result["sound.hitsOnCuts"] = measure(
      hits.length / cuts.length,
      0.35,
      hits.map(({ atMs }) => ({ atMs })),
    );
    if (music.bpm) {
      const on = cuts.filter((c) => (heard.offBeatMs(c.atMs) ?? 1e9) <= ON_BEAT_MS);
      // Some cuts land on a beat by luck; only what is above that counts.
      const luck = Math.min(0.9, (2 * ON_BEAT_MS) / (60_000 / music.bpm));
      result["pace.onBeat"] = measure(
        clamp((on.length / cuts.length - luck) / (1 - luck)),
        clamp(music.beat + cuts.length / 60, 0, 0.8),
        on.map(({ atMs }) => ({ atMs })),
      );
    }
  }
  return result;
}

// The opening, the whole, and what a model saw --------------------------------------------------

function hook(measures: Measures, cuts: Cut[], heard: SoundStats | null) {
  const early = cuts.filter((c) => c.atMs < 3000);
  measures["hook.cuts"] = measure(
    early.length,
    0.85,
    early.map(({ atMs }) => ({ atMs })),
  );
  if (heard?.speech.startsAtMs != null) {
    const { startsAtMs, exact } = heard.speech;
    measures["hook.speechAtMs"] = measure(startsAtMs, exact ? 0.9 : 0.4, [{ atMs: startsAtMs }]);
  }
}

function effects(measures: Measures) {
  const shot = measures["pace.shotMs"]?.value ?? 0;
  const parts = [
    shot ? 60_000 / shot : 0,
    measures["zoom.punchesPerMin"]?.value ?? 0,
    measures["text.perMin"]?.value ?? 0,
  ];
  measures["effects.perMin"] = measure(
    parts.reduce((a, b) => a + b),
    0.6,
  );
}

function addLook(measures: Measures, look: Look, transcribed: boolean) {
  const sure = clamp(look.sure, 0.3, 0.9);
  const seen = measures["look.kind"];
  measures["look.kind"] = measure(
    look.madeWith,
    seen?.value === look.madeWith ? 0.95 : 0.75,
    seen?.evidence,
  );
  measures["frame.layout"] = measure(look.layout, sure);
  if (look.subjectSize > 0) {
    measures["frame.subjectSize"] = measure(clamp(look.subjectSize), sure * 0.7);
    measures["frame.subjectX"] = measure(clamp(look.subjectX), sure * 0.7);
  }
  measures["text.face"] = measure(look.lettering, sure * 0.8);
  measures["hook.kind"] = measure(look.opening, sure * (transcribed ? 0.9 : 0.6));
  measures["story.beats"] = measure(
    look.beats.slice(0, 12).map((b) => b.slice(0, 80)),
    sure * (transcribed ? 0.8 : 0.4),
  );
  measures["story.tone"] = measure(look.tone.slice(0, 400), sure * 0.8);
  measures["story.energy"] = measure(clamp(look.energy, 1, 5), sure * 0.8);
  measures["story.callToAction"] = measure(look.callToAction, sure * (transcribed ? 0.9 : 0.4));
  if (transcribed && look.writing) {
    measures["story.writing"] = measure(look.writing.slice(0, 400), sure * 0.8);
  }
  const captions = measures["captions.on"]!;
  if (captions.value !== look.hasCaptions) captions.confidence = 0.4;
  else captions.confidence = 0.95;

  if (look.madeWith === "filmed" || look.madeWith === "screen") {
    for (const key of [
      "look.fill",
      "look.lineWeight",
      "look.lineColor",
      "look.background",
    ] as const) {
      delete measures[key];
    }
    return;
  }
  measures["look.fill"] = measure(look.fill, sure);
  measures["look.background"] = measure(look.background, sure);
  if (look.characters) measures["look.characters"] = measure(look.characters.slice(0, 400), sure);
  if (look.characterHeads >= 1) {
    measures["look.headsTall"] = measure(clamp(look.characterHeads, 1, 10), sure * 0.7);
  }
}

function nameAspect({ width, height }: VideoShape) {
  const ratio = width / height;
  const known = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 } as const;
  for (const [name, value] of Object.entries(known)) {
    if (Math.abs(ratio / value - 1) < 0.04) return name as keyof typeof known;
  }
  return "other" as const;
}

/** Rounds numbers and drops anything that does not fit its field. */
function tidy(measures: Measures): Measures {
  const result: Record<string, unknown> = {};
  for (const key of FIELD_KEYS) {
    const one = measures[key];
    if (!one) continue;
    const value = typeof one.value === "number" ? round(one.value, 4) : one.value;
    const checked = FIELDS[key].schema.safeParse(value);
    if (checked.success) result[key] = { ...one, value: checked.data };
  }
  return result as Measures;
}
