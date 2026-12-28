import { setImmediate } from "node:timers/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { type Clip, type ClipOf, graphicLengthMs, type Track, Transform } from "@picassio/core";
import { isOpaque, readGraphic } from "@picassio/graphics";
import { z } from "zod";
import type { Asset } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { lookAt } from "../../media/export.ts";
import { sceneOf } from "../../scenes/film.ts";
import type { Tones } from "../../style/grade.ts";
import { apart, type Colors, lookOf, matchTo, mostTypical, PLAIN } from "../../style/match.ts";
import { Draft } from "../draft.ts";
import type { EditSession } from "../session.ts";
import { defineTool } from "./tool.ts";

type Picture = ClipOf<"video"> | ClipOf<"image"> | ClipOf<"graphic">;
/** All clips that show one file with the same colours. They stay the same, or a cut would be seen. */
interface Shot {
  clips: Picture[];
  origin: string;
  tones: Tones;
  ms: number;
  isLocked: boolean;
}

/**
 * Pictures of one film that are looked at.
 * shortcut: of a film with more shots than this, only the longest are matched. Measure files once and
 * keep the result when films get that long.
 */
const MOST_PICTURES = 60;
const A_SHOT = 3;
/** Shorter side of a picture that is measured. */
const SMALL = 24;
/** With this much of a film new, the answer made the film. */
const NEW_SHARE = 0.3;

export const matchShots = defineTool({
  name: "match_shots",
  title: "Matching the colours of the shots",
  description:
    "Make shots of different origin (photos, footage, made clips, 3D films, drawings) look like one film: their light, contrast, warmth, and colour come near to one shot of the film. Skin stays natural, and nothing goes far. Call it last, when every shot is in its place. It replaces the light and colour settings of these clips.",
  input: z.object({
    clips: z
      .array(z.string())
      .min(1)
      .max(500)
      .optional()
      .describe("Short names of clips. Leave out for every shot"),
    like: z
      .string()
      .optional()
      .describe("The clip that they should look like. Leave out for the most typical shot"),
  }),
  does: "edit",
  async run(session, { clips, like }, signal) {
    const shots = shotsOf(session);
    const named = clips && new Set(session.pick(clips).map(({ clip }) => clip.id));
    const wanted = named ? shots.filter((s) => s.clips.some((c) => named.has(c.id))) : shots;
    const liked = like && session.clip(like).clip.id;
    const example = shots.find((s) => s.clips.some((c) => c.id === liked));
    if (!wanted.length || (liked && !example)) {
      const text =
        "Only videos, pictures, and graphics that fill the picture can be matched, not text, sounds, or small pictures on top.";
      throw new AppError(422, "no_shot", text);
    }
    return match(session, shots, new Set(wanted), example, signal);
  },
});

/** Whether an answer has made a film out of shots of different origin, some without colour settings. */
export function needsMatching(session: EditSession): boolean {
  if (session.isOutdated) return false;
  const shots = shotsOf(session);
  if (new Set(shots.map((s) => s.origin)).size < 2) return false;
  const old = new Set(session.found.tracks.flatMap((t) => t.clips.map(sourceOf)));
  const length = (some: Shot[]) => some.reduce((sum, s) => sum + s.ms, 0);
  const added = shots.filter((s) => !s.clips.some((c) => old.has(sourceOf(c))));
  return added.some(isPlain) && length(added) >= length(shots) * NEW_SHARE;
}

/** At the end of an answer: colours that somebody chose stay as they are. */
export const matchByItself = defineTool({
  ...{ name: matchShots.name, title: matchShots.title, description: "" },
  input: z.object({}),
  does: "edit",
  run(session, _input, signal) {
    const shots = shotsOf(session);
    return match(session, shots, new Set(shots.filter(isPlain)), undefined, signal);
  },
});

const isPlain = ({ tones }: Shot) => Object.values(tones).every((v) => v === 0);
const sourceOf = (clip: Clip) => ("assetId" in clip ? clip.assetId : clip.id);
const tonesOf = ({ color }: Picture): Tones => ({
  brightness: color.brightness,
  contrast: color.contrast,
  saturation: color.saturation,
  temperature: color.temperature,
});

function shotsOf({ doc, library }: EditSession): Shot[] {
  const files = new Map(library.map((a) => [a.id, a]));
  const shots = new Map<string, Shot>();
  for (const track of doc.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (!fillsPicture(clip, track)) continue;
      const tones = tonesOf(clip);
      const key = JSON.stringify([sourceOf(clip), tones, track.locked]);
      const shot = shots.get(key) ?? {
        ...{ clips: [], tones, ms: 0, isLocked: track.locked },
        origin: originOf(clip, files),
      };
      shot.clips.push(clip);
      shot.ms += clip.durationMs;
      shots.set(key, shot);
    }
  }
  return [...shots.values()];
}

/** A logo, a cut-out person, or a small picture on top is not a shot, and keeps its colours. */
function fillsPicture(clip: Clip, { role }: Track): clip is Picture {
  if (clip.type === "graphic") {
    const graphic = readGraphic(clip.graphic);
    return !!graphic && isOpaque(graphic);
  }
  if ((clip.type !== "video" && clip.type !== "image") || clip.removeColor) return false;
  const { scale, opacity } = clip.transform;
  return role === "main" || (scale >= 1 && opacity === 1);
}

function originOf(clip: Picture, files: Map<string, Asset>): string {
  if (clip.type === "graphic") return "drawing";
  const file = files.get(clip.assetId);
  if (file?.source === "edited") {
    return files.get(String(file.generation?.from))?.source ?? "upload";
  }
  if (file && sceneOf(file)) return "3D";
  return `${file?.source} ${clip.type}`;
}

async function match(
  session: EditSession,
  shots: Shot[],
  wanted: Set<Shot>,
  example: Shot | undefined,
  signal = new AbortController().signal,
) {
  const longest = [...shots].sort(
    (a, b) => Number(b === example) - Number(a === example) || b.ms - a.ms,
  );
  const seen = longest.slice(0, MOST_PICTURES);
  const colors = await colorsOf(session, seen, signal);
  const looks = seen.map((shot, i) => {
    const plain = colors[i]!;
    return { shot, plain, ms: shot.ms, look: lookOf(plain, shot.tones) };
  });
  // Drawings have colours of their own, and black and white is a choice. Neither is an example by itself.
  const natural = looks.filter(
    ({ shot, look }) => shot.origin !== "drawing" && look.saturation > 0.03,
  );
  const typical = example
    ? looks.find(({ shot }) => shot === example)!
    : mostTypical(natural.length ? natural : looks)!;

  const draft = new Draft(session.doc);
  const changed: string[] = [];
  for (const { shot, plain, look } of looks) {
    if (shot === typical.shot || shot.isLocked || !wanted.has(shot)) continue;
    // Each takes a moment of the processor, and the server has others to answer.
    await setImmediate();
    signal.throwIfAborted();
    const tones = matchTo(plain, typical.look, { isDrawn: shot.origin === "drawing" });
    const color = tones ?? PLAIN;
    const after = lookOf(plain, color);
    // What it has already may be as near, such as after an earlier call.
    if (apart(after, typical.look) >= apart(look, typical.look) - 0.005) continue;
    draft.do(
      ...shot.clips.map(({ id }) => ({
        ...{ type: "clip.update" as const, clipId: id },
        patch: { color: { ...color } },
      })),
    );
    changed.push(`${session.clips.of(shot.clips[0]!.id)} ${inWords(color)}`);
  }
  const like = session.clips.of(typical.shot.clips[0]!.id);
  if (!changed.length) {
    return {
      text: `These shots already look like one film, or a change would make one of them unnatural. Nothing changed. Measured against ${like}.`,
      said: "The shots already look like one film",
    };
  }
  const count = `${changed.length} ${changed.length === 1 ? "shot" : "shots"}`;
  const change = await session.edit(`Match the colours of ${count}`, draft.ops);
  return {
    text: `Matched to ${like}: ${changed.slice(0, 12).join("; ")}${changed.length > 12 ? `; and ${changed.length - 12} more` : ""}. ${change}`,
    said: `Matched the colours of ${count}`,
  };
}

const inWords = ({ brightness, contrast, saturation, temperature }: Tones) =>
  [
    brightness && (brightness > 0 ? "lighter" : "darker"),
    contrast && (contrast > 0 ? "more contrast" : "less contrast"),
    temperature && (temperature > 0 ? "warmer" : "cooler"),
    saturation && (saturation > 0 ? "more colour" : "less colour"),
  ]
    .filter(Boolean)
    .join(", ") || "as it was made";

/** The colours of every shot alone, as an export draws it, filling the picture and without colour settings. */
async function colorsOf(
  { doc, services, options }: EditSession,
  shots: Shot[],
  signal: AbortSignal,
): Promise<Colors[]> {
  const each = Math.max(1, Math.min(A_SHOT, Math.floor(MOST_PICTURES / shots.length)));
  const probes = shots.flatMap((shot) =>
    Array.from({ length: shot.origin.endsWith("image") ? 1 : each }, (_, i) => ({
      shot,
      clip: at(shot, (i + 0.5) / each),
    })),
  );
  const clips = probes.map(({ clip }, i) => ({ ...clip, id: `probe${i}`, startMs: i * 1000 }));
  const track = { ...doc.tracks.find((t) => t.role === "main")!, hidden: false, clips };
  const drawn = await lookAt(
    services,
    {
      ...{ doc: { ...doc, tracks: [track] }, times: clips.map((c) => c.startMs) },
      ...{ ownerId: options.ownerId, projectId: options.projectId },
    },
    signal,
  );
  const scale = SMALL / Math.min(doc.canvas.width, doc.canvas.height);
  const width = Math.round(doc.canvas.width * scale);
  const height = Math.round(doc.canvas.height * scale);
  const small = await Promise.all(
    drawn.map(async (jpeg) => {
      const pen = createCanvas(width, height).getContext("2d");
      pen.drawImage(await loadImage(jpeg), 0, 0, width, height);
      const { data } = pen.getImageData(0, 0, width, height);
      return data.filter((_, i) => i % 4 !== 3);
    }),
  );
  return shots.map((shot) =>
    Uint8Array.from(small.flatMap((rgb, i) => (probes[i]!.shot === shot ? [...rgb] : []))),
  );
}

/** One second of a shot, from this part of all that its clips show. */
function at({ clips, ms }: Shot, part: number): Picture {
  let into = part * ms;
  const clip = clips.find((c) => {
    if (into < c.durationMs) return true;
    into -= c.durationMs;
    return false;
  })!;
  const plain = {
    ...{ durationMs: 1000, transitionIn: null },
    color: { ...clip.color, ...PLAIN, vignette: 0, grain: 0, blur: 0 },
    transform: Transform.parse({ crop: clip.transform.crop }),
  };
  if (clip.type === "image") return { ...clip, ...plain };
  if (clip.type === "video") return { ...clip, ...plain, inMs: clip.inMs + into * clip.speed };
  const offsetMs = Math.round(clip.offsetMs + into);
  return { ...clip, ...plain, offsetMs, lengthMs: graphicLengthMs(clip) };
}
