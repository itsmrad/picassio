import {
  AssetRef,
  type Canvas,
  clipEnd,
  isTall,
  newId,
  type ProjectDoc,
  SAFE,
} from "@picassio/core";
import { type Film, type FilmPlan, FPS, SHAPES } from "@picassio/scenes";
import { Acting } from "@picassio/scenes/act";
import { isWith, letteringOf, roomFor } from "@picassio/scenes/effects/room";
import type { Draft } from "../agent/draft.ts";
import { type Asset, Assets } from "../assets/service.ts";
import { captionStyle, filmCaptions } from "./captions.ts";
import { addCard } from "./card.ts";

/** What voices are brought to, in LUFS, and how far below them music stays. */
const VOICE_LUFS = -15;
const MUSIC_BELOW = 10;
/** What the project takes from the music while somebody speaks, and gives back between the words. */
const DUCK_DB = 4;
/** The sound of a place is felt more than heard. */
const ROOM_BELOW = 22;
/** Music in a film where nobody speaks is all there is to hear. */
const ALONE_LUFS = -20;
const HIT_DB = -4;
const NOISE_DB = -9;

export interface ToPlace {
  asset: Asset;
  plan: FilmPlan;
  title: string;
  label?: string;
  card?: Film["card"];
  music?: Asset;
  /** Steps, knocks, and doors, each at its moment and already as loud as it should be. */
  contacts?: Asset;
  /** The quiet sound of the places. */
  rooms?: Asset;
  /** In LUFS, by file. */
  loudness: Record<string, number>;
  /** The files that lines and noises name. */
  files: Map<string, Asset>;
  /** Clips of the last time that are replaced. */
  replaces: string[];
}

/** Puts a filmed scene on the timeline: picture, voices, captions, effects, and music. */
export function arrange(draft: Draft, given: ToPlace): string[] {
  const { asset, plan, title, label, card, music, contacts, rooms, loudness, files, replaces } =
    given;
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
      ducking: { enabled: true, amountDb: -DUCK_DB },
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
    // The film does not go on without its picture.
    const left = at + length - ms(line.from);
    const durationMs = Math.min(all, Math.round(line.seconds * 1000) + 120, left);
    if (durationMs <= 0) continue;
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
  const tall = isTall(canvas);
  const labelled = { y: tall ? SAFE.top + 0.02 : 0.06, size: tall ? 0.02 : 0.035 };
  const taken = addCaptions(
    draft,
    plan,
    at,
    own,
    label ? labelled : undefined,
    card ? addCard(draft, plan, at, own, card) : 0,
  );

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
  if (contacts) add("sfx", contacts, at, 0);
  if (rooms)
    add(
      "sfx",
      rooms,
      at,
      VOICE_LUFS - ROOM_BELOW - (loudness[rooms.id] ?? VOICE_LUFS - ROOM_BELOW),
    );
  if (music) {
    const speaks = lines.some((line) => line.voice);
    const { ducking } = draft.doc.audio;
    // The project already lowers it while somebody speaks, so between the words it may be louder.
    const ducked = speaks && ducking.enabled ? Math.min(6, -ducking.amountDb) : 0;
    const wanted = speaks ? VOICE_LUFS - MUSIC_BELOW : ALONE_LUFS;
    add("music", music, at, wanted + ducked - (loudness[music.id] ?? wanted));
  }
  addWords(draft, canvas, plan, ms, own, taken);
  if (label)
    addText(draft, canvas, label, at, length, own, {
      ...labelled,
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

/** A part of the height of the picture where something is written already. */
interface Taken {
  y: number;
  /** From its middle to its edge. */
  half: number;
  from: number;
  to: number;
}

/** Answers with where they stand, so that nothing else is written over them. */
function addCaptions(
  draft: Draft,
  plan: FilmPlan,
  at: number,
  own: (id: string) => string,
  label?: { y: number; size: number },
  cardMs = 0,
): Taken[] {
  const { canvas } = draft.doc;
  const style = captionStyle(canvas, plan);
  const end = at + Math.round(plan.seconds * 1000);
  const under = label && label.y + label.size;
  // The first words are read on the post.
  const clips = filmCaptions(plan, style, canvas, at, under).filter(
    ({ startMs, durationMs }) => startMs + durationMs / 2 >= at + cardMs,
  );
  const taken = clips.map(({ y = style.y, startMs, durationMs, words }) => ({
    y,
    half: style.text.size * (words.length > 1 ? 1.15 : 0.6),
    ...{ from: startMs, to: startMs + durationMs },
  }));
  if (label) taken.push({ y: label.y, half: label.size / 2, from: at, to: end });
  if (!clips.length) return taken;
  const from = clips[0]!.startMs;
  const track = draft.trackFor("captions", from, end - from);
  if (!track.clips.length)
    draft.do({ type: "track.update", trackId: track.id, patch: { captionStyle: style } });
  for (const clip of clips) {
    own(clip.id);
    draft.do({ type: "clip.add", trackId: track.id, clip });
  }
  return taken;
}

const SHOWN_MS = 750;
const SHORTEST_MS = 200;
/** KNOCK and its like, large over the picture, a little askew, and never over a face. */
function addWords(
  draft: Draft,
  canvas: Canvas,
  plan: FilmPlan,
  ms: (time: number) => number,
  own: () => string,
  taken: Taken[],
) {
  const { noises } = plan.sound;
  const shown = noises.filter((n) => n.word).sort((a, b) => a.from - b.from);
  const cuts = plan.shots.map((shot) => shot.from / FPS);
  for (const [i, { word, from }] of shown.entries()) {
    const next = shown[i + 1];
    // It goes with its picture, unless it came too late to be read by then.
    const cut = cuts.find((one) => ms(one) - ms(from) >= SHORTEST_MS) ?? plan.seconds;
    const until = Math.min(ms(cut), next ? ms(next.from) : Number.POSITIVE_INFINITY);
    const long = Math.min(SHOWN_MS, Math.max(SHORTEST_MS, until - ms(from)));
    const shot = plan.shots.findLast((one) => one.from / FPS <= from + 0.5 / FPS)!;
    const during = { at: Math.max(0, from - shot.from / FPS), for: long / 1000 };
    const acting = new Acting(shot);
    const written = [
      ...taken
        .filter((one) => ms(from) < one.to && ms(from) + long > one.from)
        .map(({ y, half }) => ({ x: 0.5, y, wide: 1, high: 2 * half })),
      ...letteringOf(acting, plan.shape).flatMap((one) =>
        isWith(one.effect, during) ? one.box : [],
      ),
    ];
    const text = word!.toUpperCase();
    const { x, y, letters, tilt } = roomFor(
      { show: "word", text, ...during },
      acting,
      plan.shape,
      written,
      i,
    );
    addText(draft, canvas, text, ms(from), long, own, {
      x,
      y,
      size: letters,
      weight: 900,
      rotation: tilt,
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
