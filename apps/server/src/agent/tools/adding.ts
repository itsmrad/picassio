import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AssetRef,
  type Canvas,
  type ClipInput,
  Color,
  captionWords,
  clipEnd,
  insideX,
  isSourced,
  isTall,
  isVisual,
  newId,
  SAFE,
  STICKER_SCALE,
  TextAnimation,
} from "@picassio/core";
import { z } from "zod";
import { type Asset, Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { canBeSeeThrough, isSeeThrough } from "../../media/convert.ts";
import type { Services } from "../../services.ts";
import { Draft } from "../draft.ts";
import { sameLevel, setLevel } from "../level.ts";
import { hearWish, OpeningAsked, refuseWordsFirst } from "../opening.ts";
import { sec, span, Time } from "../time.ts";
import { quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

const STILL_MS = 4000;
const MAX_REPEATS = 200;

/** A picture with a clear background, which would cover the video if it were as large. */
async function isSticker({ assets, ffmpeg, storage }: Services, asset: Asset, signal: AbortSignal) {
  if (!canBeSeeThrough(asset.mime)) return false;
  const folder = await mkdtemp(join(tmpdir(), "picassio-sticker-"));
  try {
    const path = join(folder, "original");
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    return await isSeeThrough(ffmpeg, path, asset.mime, signal);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export const addMedia = defineTool({
  name: "add_media",
  title: "Adding a file",
  description:
    'Put a file from the list on the timeline. how: "end" after the last main clip; "insert" at "at" and push the rest later; "over" shows it on top from "at" while the sound below goes on (for B-roll and images; one with a clear background is small, as a sticker); "sound" adds music, a voice, or an effect; "replace" swaps the file of the clip named in "replace", keeping its place, for example another song.',
  input: z.object({
    file: z.string(),
    how: z.enum(["end", "insert", "over", "sound", "replace"]),
    at: Time.optional(),
    seconds: z.number().min(0.05).optional().describe("How long it plays. Images: 4 if not given"),
    file_from: z.number().min(0).default(0).describe("Start at this second of the file"),
    replace: z.string().optional(),
    sound: z.enum(["music", "voice", "sfx"]).default("music"),
    loop: z.boolean().default(false).describe("Music: repeat it until the video ends"),
    keep_sound: z.boolean().default(false).describe('With "over": also play the file\'s sound'),
  }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    const asset = await session.file(input.file);
    if (asset.status !== "ready") {
      throw new AppError(
        422,
        "not_ready",
        asset.status === "failed"
          ? `${quoted(asset.name)} could not be made or read, so it cannot be used.`
          : `${quoted(asset.name)} is not ready yet. Call progress with it to wait.`,
      );
    }
    const name = quoted(asset.name);
    // Only in work that a person agreed to, where nobody else looks at each clip.
    const isNew = asset.kind === "video" && asset.generation && !session.doc.assets[asset.id];
    if (isNew && session.options.budget && !session.seen.has(asset.id)) {
      const text = `Look at ${name} with study_file before you place it.`;
      throw new AppError(409, "not_seen", text);
    }
    const draft = new Draft(session.doc);
    if (!draft.doc.assets[asset.id]) {
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
    }
    const inMs = Math.round(input.file_from * 1000);
    const longest = asset.durationMs === null ? null : asset.durationMs - inMs;
    if (longest !== null && longest < 1) {
      throw new AppError(422, "past_end", `${name} is only ${sec(asset.durationMs!)}s long.`);
    }
    const wanted = input.seconds === undefined ? undefined : Math.round(input.seconds * 1000);
    const length = Math.min(longest ?? Number.POSITIVE_INFINITY, wanted ?? longest ?? STILL_MS);
    const videoEnd = session.durationMs;
    const at = input.at === undefined ? 0 : session.at(input.at);

    const make = (startMs: number, durationMs: number, as = asset.kind): ClipInput => {
      const base = { id: newId("clip"), name: asset.name, startMs, durationMs, assetId: asset.id };
      if (as === "image") return { type: "image", ...base, transform: { fit: "cover" } };
      if (as === "audio") return { type: "audio", ...base, inMs };
      return { type: "video", ...base, inMs, transform: { fit: "cover" } };
    };
    const done = async (label: string, text: string) => ({
      text: `${text} ${await session.edit(label, draft.ops)}`,
    });
    const picture = () => {
      if (asset.kind === "audio") {
        throw new AppError(422, "no_picture", `${name} is sound. Use how "sound".`);
      }
    };
    const main = session.doc.tracks.find((t) => t.role === "main")!;

    switch (input.how) {
      case "end": {
        picture();
        const last = main.clips.at(-1);
        const startMs = last ? clipEnd(last) : 0;
        draft.do({ type: "clip.add", trackId: main.id, clip: make(startMs, length) });
        return done(`Add ${asset.name}`, `Added ${name} at ${span(startMs, startMs + length)}.`);
      }
      case "insert": {
        picture();
        draft.splitAt(at);
        const clip = make(at, length);
        draft.do({ type: "clip.add", trackId: main.id, clip, ripple: "all" });
        return done(`Insert ${asset.name}`, `Inserted ${name} at ${span(at, at + length)}.`);
      }
      case "over": {
        picture();
        const durationMs = Math.min(length, Math.max(1, videoEnd - at) || length);
        const track = draft.trackFor("overlay", at, durationMs);
        const clip = make(at, durationMs);
        if (clip.type === "video") clip.muted = !input.keep_sound;
        const sticker = await isSticker(session.services, asset, signal);
        if (sticker && clip.type === "image") {
          clip.transform = { fit: "contain", scale: STICKER_SCALE };
        }
        draft.do({ type: "clip.add", trackId: track.id, clip });
        return done(
          `Show ${asset.name}`,
          `${name} now shows on top at ${span(at, at + durationMs)}${sticker ? ", small and in the middle, because its background is clear" : ""}.`,
        );
      }
      case "sound": {
        if (asset.kind === "image" || !asset.hasAudio) {
          throw new AppError(422, "no_sound", `${name} has no sound.`);
        }
        const isMusic = input.sound === "music";
        // Music stops with the picture. A voice may run past it, so nothing is lost.
        const until = isMusic && videoEnd > at ? videoEnd : Number.POSITIVE_INFINITY;
        const stop = wanted === undefined ? until : Math.min(until, at + wanted);
        const each = longest ?? length;
        const forever = stop === Number.POSITIVE_INFINITY;
        const times = input.loop && !forever ? Math.max(1, Math.ceil((stop - at) / each)) : 1;
        if (times > MAX_REPEATS) {
          throw new AppError(
            422,
            "too_many",
            `${name} is so short that it would play ${times} times. ${MAX_REPEATS} is the most. Choose a longer file.`,
          );
        }
        const track = draft.trackFor(
          input.sound,
          at,
          Math.min(stop - at, input.loop ? Number.POSITIVE_INFINITY : each),
        );
        const clips = Array.from({ length: times }, (_, i) => {
          const start = at + i * each;
          const durationMs = Math.min(each, stop - start);
          return make(start, durationMs, "audio");
        });
        draft.do(...clips.map((clip) => ({ type: "clip.add" as const, trackId: track.id, clip })));
        const ids = clips.map((clip) => clip.id);
        // A voice is what the others are measured by.
        const level =
          input.sound === "voice" ? "" : await setLevel(session, draft, asset, ids, signal);
        const end = Math.min(stop, at + times * each);
        const short = isMusic && end < videoEnd - 500;
        return done(
          `Add ${asset.name}`,
          `Added ${name} as ${input.sound} at ${span(at, end)}.${short ? ` It ends before the video does (${sec(videoEnd)}s); loop repeats it.` : ""}${level}`,
        );
      }
      case "replace": {
        if (!input.replace) throw new AppError(422, "missing", "Name the clip to replace.");
        const { clip: old, track } = session.clip(input.replace);
        if (track.kind === "visual") picture();
        const clip = make(
          old.startMs,
          Math.min(length, old.durationMs),
          track.kind === "audio" ? "audio" : asset.kind,
        );
        if (isSourced(old) && clip.type !== "image" && isSourced(clip as typeof old)) {
          const { muted, fadeInMs, fadeOutMs } = old;
          const gainDb =
            track.role === "music" || track.role === "sfx"
              ? await sameLevel(session, old, asset, { inMs, durationMs: clip.durationMs! }, signal)
              : old.gainDb;
          Object.assign(clip, { gainDb, muted, fadeInMs, fadeOutMs });
        }
        if (old.type !== "caption" && isVisual(old)) {
          Object.assign(clip, {
            transform: { ...old.transform, fit: "cover" },
            transitionIn: old.transitionIn,
          });
        }
        draft.do(
          { type: "clip.remove", clipIds: [old.id], ripple: "none" },
          { type: "clip.add", trackId: track.id, clip },
        );
        const gap = old.durationMs - clip.durationMs;
        return done(
          `Replace with ${asset.name}`,
          `Replaced ${session.clips.of(old.id)} with ${name}.${gap > 0 ? ` The new file is ${sec(gap)}s shorter.` : ""}`,
        );
      }
    }
  },
});

const Place = z
  .enum(["top", "middle", "bottom", "top_left", "top_right", "bottom_left", "bottom_right"])
  .describe("Corners are for small labels, such as a name");

export const text = defineTool({
  name: "text",
  title: "Writing on the picture",
  description:
    "Put a title or other words on the picture, or change ones that are there (give clip). For subtitles of what is said use captions. To delete text use arrange.",
  input: z.object({
    clip: z.string().optional(),
    text: z.string().min(1).max(2000).optional(),
    at: Time.optional(),
    seconds: z.number().min(0.1).optional().describe("How long it shows. 3 if not given"),
    place: Place.optional(),
    size: z
      .number()
      .min(0.01)
      .max(0.5)
      .optional()
      .describe("Part of the picture's height. A title is 0.09, small text 0.04"),
    color: Color.optional().describe("#rrggbb"),
    background: Color.nullable().optional().describe("#rrggbb box behind the text, or null"),
    font: z.string().max(60).optional(),
    weight: z.number().int().min(100).max(900).optional(),
    uppercase: z.boolean().optional(),
    animate: TextAnimation.optional().describe("How it appears"),
    opening_asked: OpeningAsked,
  }),
  does: "edit",
  async run(session, input) {
    const { doc } = session;
    hearWish(session, input.opening_asked);
    const draft = new Draft(doc);
    const tall = isTall(doc.canvas);
    const style = {
      ...(input.size !== undefined && { size: input.size }),
      ...(input.color && { color: input.color }),
      ...(input.background !== undefined && {
        background: input.background && { color: input.background, padding: 0.35, radius: 0.2 },
      }),
      ...(input.font && { font: input.font }),
      ...(input.weight && { weight: input.weight }),
      ...(input.uppercase !== undefined && { uppercase: input.uppercase }),
      ...(input.place && { align: input.place.split("_")[1] ?? "center" }),
    };
    const placed = (words: string, size: number) =>
      input.place && placeText(doc.canvas, input.place, words, size);
    const animate = input.animate && {
      animateIn: input.animate,
      animateOut: input.animate === "none" ? "none" : "fade",
    };
    if (input.clip) {
      const { clip } = session.clip(input.clip);
      if (clip.type !== "text") {
        throw new AppError(422, "not_text", `${input.clip} is ${clip.type}, not text.`);
      }
      const startMs = input.at === undefined ? clip.startMs : session.at(input.at);
      const patch = {
        ...(input.text && { text: input.text }),
        startMs,
        ...(input.seconds && { durationMs: Math.round(input.seconds * 1000) }),
        ...(input.place && {
          transform: placed(input.text ?? clip.text, input.size ?? clip.style.size),
        }),
        ...animate,
        style,
      };
      draft.do({ type: "clip.update", clipId: clip.id, patch });
      return { text: `Changed the text. ${await session.edit("Change text", draft.ops)}` };
    }
    if (!input.text) throw new AppError(422, "missing", "Give the text to show.");
    const startMs = input.at === undefined ? 0 : session.at(input.at);
    let durationMs = Math.round((input.seconds ?? 3) * 1000);
    const left = session.durationMs - startMs;
    // Text that outlasts the picture would leave a black end.
    if (left >= 500) durationMs = Math.min(durationMs, left);
    const track = draft.trackFor("overlay", startMs, durationMs);
    const title = input.place?.includes("_") ? 0.04 : 0.09;
    const size = input.size ?? (tall ? Math.min(title, 0.05) : title);
    draft.do({
      type: "clip.add",
      trackId: track.id,
      clip: {
        type: "text",
        id: newId("clip"),
        startMs,
        durationMs,
        text: input.text,
        transform: placed(input.text, size) ?? placeText(doc.canvas, "middle", input.text, size),
        style: {
          size,
          shadow: true,
          maxWidth: tall ? 0.64 : 0.8,
          ...style,
        } as object,
        animateIn: "fade",
        animateOut: "fade",
        ...(animate as object),
      },
    });
    const covers =
      input.place?.startsWith("bottom") &&
      captionWords(doc, "trk_captions").some(
        (w) => w.endMs > startMs && w.startMs < startMs + durationMs,
      );
    refuseWordsFirst(session, draft.doc);
    const change = await session.edit(`Add text "${input.text.slice(0, 40)}"`, draft.ops);
    return {
      text: `Added "${input.text.slice(0, 60)}" at ${span(startMs, startMs + durationMs)}. ${change}${covers ? " Captions are also near the bottom then, so check they do not touch." : ""}`,
    };
  },
});

/** Clear of the edges, and of what phone apps draw over a tall video. */
function placeText(canvas: Canvas, place: z.infer<typeof Place>, words: string, size: number) {
  const tall = isTall(canvas);
  const top = tall ? SAFE.top + 0.05 : size < 0.06 ? 0.08 : 0.14;
  const bottom = tall ? SAFE.bottom - 0.1 : size < 0.06 ? 0.92 : 0.84;
  const y = place === "middle" ? (tall ? 0.42 : 0.5) : place.startsWith("top") ? top : bottom;
  const side = place.split("_")[1];
  return { x: insideX(canvas, side === "left" ? 0 : side ? 1 : 0.5, words, size), y };
}
