import {
  AssetRef,
  type Canvas,
  clipEnd,
  isTall,
  newId,
  type ProjectDoc,
  SAFE,
} from "@picassio/core";
import { type FilmPlan, FPS, SHAPES } from "@picassio/scenes";
import { clearOfFaces } from "@picassio/scenes/check";
import type { Draft } from "../agent/draft.ts";
import { type Asset, Assets } from "../assets/service.ts";
import { captionStyle, filmCaptions, isSaidIn } from "./captions.ts";

/** What voices are brought to, in LUFS, and how far below them music stays. */
const VOICE_LUFS = -15;
const MUSIC_BELOW = 19;
/** Music in a film where nobody speaks is all there is to hear. */
const ALONE_LUFS = -20;
const HIT_DB = -4;
const NOISE_DB = -9;

export interface ToPlace {
  asset: Asset;
  plan: FilmPlan;
  title: string;
  label?: string;
  music?: Asset;
  /** In LUFS, by file. */
  loudness: Record<string, number>;
  /** The files that lines and noises name. */
  files: Map<string, Asset>;
  /** Clips of the last time that are replaced. */
  replaces: string[];
}

/** Puts a filmed scene on the timeline: picture, voices, captions, effects, and music. */
export function arrange(draft: Draft, given: ToPlace): string[] {
  const { asset, plan, title, label, music, loudness, files, replaces } = given;
  const placed: string[] = [];
  const own = (id = newId("clip")) => {
    placed.push(id);
    return id;
  };
  const known = (one: Asset) => {
    if (!draft.doc.assets[one.id])
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(one)) });
    return one.id;
  };
  const main = draft.doc.tracks.find((t) => t.role === "main")!;
  const isFirst = draft.doc.tracks.every((t) => t.clips.every((c) => replaces.includes(c.id)));
  const at = removeOld(draft, main.id, replaces);
  const length = Math.round(plan.seconds * 1000);
  if (isFirst) {
    const { width, height } = SHAPES[plan.shape];
    draft.do({
      type: "project.update",
      canvas: { width, height, fps: FPS },
      // Little, because the music is quiet by itself.
      ducking: { enabled: true, amountDb: -6 },
    });
  }
  const { canvas } = draft.doc;
  draft.do({
    type: "clip.add",
    trackId: main.id,
    clip: {
      type: "video",
      id: own(),
      name: title,
      startMs: at,
      durationMs: length,
      assetId: known(asset),
      transform: { fit: "cover" },
    },
    ripple: "all",
  });

  const { lines, noises } = plan.sound;
  const ms = (time: number) => at + Math.round(time * 1000);
  for (const line of lines) {
    const voice = line.voice && files.get(line.voice);
    if (!voice) continue;
    const all = Math.floor((voice.durationMs ?? 0) / (line.speed ?? 1));
    const durationMs = Math.min(all, Math.round(line.seconds * 1000) + 120);
    const track = draft.trackFor("voice", ms(line.from), durationMs);
    draft.do({
      type: "clip.add",
      trackId: track.id,
      clip: {
        type: "audio",
        id: own(),
        name: line.who,
        startMs: ms(line.from),
        durationMs,
        assetId: known(voice),
        ...(line.speed && { speed: line.speed }),
        gainDb: between(VOICE_LUFS - (loudness[voice.id] ?? VOICE_LUFS), -12, 14),
      },
    });
  }
  addCaptions(draft, plan, at, own);

  const add = (role: "music" | "sfx", file: Asset, startMs: number, gainDb: number) => {
    const durationMs = Math.min(file.durationMs ?? 0, at + length - startMs);
    if (durationMs < 40) return;
    const track = draft.trackFor(role, startMs, durationMs);
    draft.do({
      type: "clip.add",
      trackId: track.id,
      clip: {
        type: "audio",
        id: own(),
        name: file.name,
        startMs,
        durationMs,
        assetId: known(file),
        gainDb: between(gainDb, -40, 8),
      },
    });
  };
  for (const { sound, from, hit, quieter } of noises) {
    const file = files.get(sound);
    if (file) add("sfx", file, ms(from), (hit ? HIT_DB : NOISE_DB) - quieter);
  }
  if (music) {
    const speaks = lines.some((line) => line.voice);
    const { ducking } = draft.doc.audio;
    // The project already lowers it while somebody speaks, so between the words it may be louder.
    const ducked = speaks && ducking.enabled ? Math.min(6, -ducking.amountDb) : 0;
    const wanted = speaks ? VOICE_LUFS - MUSIC_BELOW : ALONE_LUFS;
    add("music", music, at, wanted + ducked - (loudness[music.id] ?? wanted));
  }
  addWords(draft, canvas, plan, ms, own);
  if (label)
    addText(draft, canvas, label, at, length, own, {
      y: isTall(canvas) ? SAFE.top + 0.02 : 0.06,
      size: isTall(canvas) ? 0.02 : 0.035,
      weight: 700,
    });
  return placed;
}

const between = (value: number, low: number, high: number) =>
  Math.round(Math.min(high, Math.max(low, value)) * 10) / 10;

/** Takes the last film of this scene out. Answers with where the new one goes. */
function removeOld(draft: Draft, mainId: string, replaces: string[]): number {
  const all = draft.doc.tracks.flatMap((t) => t.clips.map((clip) => ({ clip, track: t })));
  const old = all.filter(({ clip }) => replaces.includes(clip.id));
  const picture = old.find(({ track }) => track.id === mainId)?.clip;
  const others = old.filter(({ clip }) => clip !== picture).map(({ clip }) => clip.id);
  if (others.length) draft.do({ type: "clip.remove", clipIds: others, ripple: "none" });
  if (picture) {
    draft.do({ type: "clip.remove", clipIds: [picture.id], ripple: "all" });
    return picture.startMs;
  }
  const last = draft.doc.tracks.find((t) => t.id === mainId)?.clips.at(-1);
  return last ? clipEnd(last) : 0;
}

function addCaptions(draft: Draft, plan: FilmPlan, at: number, own: (id: string) => string) {
  const { canvas } = draft.doc;
  const style = captionStyle(canvas);
  const clips = filmCaptions(plan, style, canvas, at);
  if (!clips.length) return;
  const from = clips[0]!.startMs;
  const track = draft.trackFor("captions", from, at + Math.round(plan.seconds * 1000) - from);
  if (!track.clips.length)
    draft.do({ type: "track.update", trackId: track.id, patch: { captionStyle: style } });
  for (const clip of clips) {
    own(clip.id);
    draft.do({ type: "clip.add", trackId: track.id, clip });
  }
}

const SHOWN_MS = 750;
/** KNOCK and its like, large over the picture, a little askew, and not over a face. */
function addWords(
  draft: Draft,
  canvas: Canvas,
  plan: FilmPlan,
  ms: (time: number) => number,
  own: () => string,
) {
  const { noises } = plan.sound;
  const shown = noises.filter((n) => n.word);
  const tall = isTall(canvas);
  const size = tall ? 0.075 : 0.14;
  for (const [i, { word, from }] of shown.entries()) {
    const next = shown[i + 1];
    const long = Math.min(SHOWN_MS, next ? Math.max(200, ms(next.from) - ms(from)) : SHOWN_MS);
    const isSaid = isSaidIn(plan.sound, from, from + long / 1000);
    const usual = tall ? [0.2, 0.26, 0.23][i % 3]! : 0.2;
    // Where the captions are is free while nobody speaks.
    const heights = tall ? [0.17, 0.33, 0.4, 0.47] : [0.12, 0.35, 0.5, 0.62];
    const { x, y } = clearOfFaces(
      plan,
      [0, 0.1, 0.2, 0.3, 0.5, 0.7].map((k) => from + k),
      [usual, ...heights, ...(isSaid ? [] : [tall ? 0.6 : 0.8])].map((y) => ({
        x: [0.38, 0.6, 0.48][i % 3]!,
        y,
        wide: Math.min(0.9, (word!.length * 0.62 * size * canvas.height) / canvas.width),
        high: size,
      })),
    );
    addText(draft, canvas, word!.toUpperCase(), ms(from), long, own, {
      x,
      y,
      size,
      weight: 900,
      rotation: [-8, 6, -4][i % 3]!,
      pop: true,
    });
  }
}

function addText(
  draft: Draft,
  _canvas: ProjectDoc["canvas"],
  text: string,
  startMs: number,
  durationMs: number,
  own: () => string,
  look: { x?: number; y: number; size: number; weight: number; rotation?: number; pop?: boolean },
) {
  const track = draft.trackFor("overlay", startMs, durationMs);
  draft.do({
    type: "clip.add",
    trackId: track.id,
    clip: {
      ...{ type: "text", id: own(), startMs, durationMs, text },
      transform: { x: look.x ?? 0.5, y: look.y, rotation: look.rotation ?? 0 },
      style: {
        size: look.size,
        weight: look.weight,
        uppercase: true,
        maxWidth: 0.9,
        stroke: { color: "#000000", width: 0.12 },
        ...(look.pop && { color: "#ffe14d" }),
      },
      ...(look.pop && { animateIn: "pop" as const }),
    },
  });
}
