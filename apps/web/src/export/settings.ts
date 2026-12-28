import type { ProjectDoc } from "@picassio/core";
import type { InferRequestType } from "hono/client";
import { z } from "zod";
import { clock } from "../dock/clock.ts";
import type { api } from "../lib/api.ts";

export type ExportSettings = InferRequestType<
  (typeof api.projects)[":id"]["exports"]["$post"]
>["json"];
export type Format = ExportSettings["format"];
export type Quality = NonNullable<ExportSettings["quality"]>;

export const FORMATS: { value: Format; label: string; hint: string }[] = [
  { value: "mp4", label: "MP4 video", hint: "Plays everywhere. The best choice for posting." },
  { value: "webm", label: "WebM video", hint: "Smaller files for websites. Takes longer." },
  { value: "gif", label: "GIF", hint: "Short loops without sound." },
  { value: "mp3", label: "MP3 sound", hint: "Only the sound, in a small file." },
  { value: "wav", label: "WAV sound", hint: "Only the sound, in full quality." },
  { value: "png", label: "PNG picture", hint: "The picture at the playhead." },
];

export const RATES = [24, 25, 30, 50, 60] as const;

export const isSound = (format: Format) => format === "mp3" || format === "wav";
export const isMoving = (format: Format) => ["mp4", "webm", "gif"].includes(format);
export const hasQuality = (format: Format) => ["mp4", "webm", "mp3"].includes(format);

/** Tells one export in the list from the next: "MP4 video, 720p, 0:02 to 0:05". */
export function describe({ format, resolution, startMs = 0, endMs }: ExportSettings): string {
  const part = format !== "png" && endMs !== undefined;
  return [
    FORMATS.find((f) => f.value === format)!.label,
    resolution && `${resolution}p`,
    part && `${clock(startMs)} to ${clock(endMs)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The part of a project that is still there, at least a tenth of a second. */
export function within([startMs, endMs]: [number, number], lengthMs: number): [number, number] {
  const end = Math.min(endMs, lengthMs);
  return [Math.max(0, Math.min(startMs, end - 100)), end];
}

type Canvas = ProjectDoc["canvas"];
const shortSide = ({ width, height }: Canvas) => Math.min(width, height);

/** Sizes to choose from, as the length of the shorter side. */
export function sizesFor(format: Format, canvas: Canvas): number[] {
  const usual = format === "gif" ? [320, 480, 720] : [720, 1080, 1440, 2160];
  const own = format === "gif" ? [] : [shortSide(canvas)];
  return [...new Set([...usual, ...own])].sort((a, b) => a - b);
}

export const usualSize = (format: Format, canvas: Canvas) =>
  format === "gif" ? 480 : shortSide(canvas);

/** The same sum as the server does, so that the promise is kept to the pixel. */
export function pixels(canvas: Canvas, short: number): { width: number; height: number } {
  const even = (side: number) => 2 * Math.round((side * short) / shortSide(canvas) / 2);
  return { width: even(canvas.width), height: even(canvas.height) };
}

// shortcut: a little more than the bits for each pixel measured on filmed video. Drawings come out
// much smaller and strong grain larger. Use the sizes of earlier exports when people ask for a
// closer number.
const PIXEL_BITS: Partial<Record<Format, Record<Quality, number>>> = {
  mp4: { small: 0.015, standard: 0.05, high: 0.09 },
  webm: { small: 0.01, standard: 0.015, high: 0.025 },
  gif: { small: 1.8, standard: 1.8, high: 1.8 },
};
const SOUND_BITS: Record<Quality, number> = { small: 128e3, standard: 192e3, high: 320e3 };

/** The size a file usually stays under, in bytes. Close for sound. null when there is no telling. */
export function likelyBytes(
  { format, quality = "standard" }: Pick<ExportSettings, "format" | "quality">,
  size: { width: number; height: number },
  fps: number,
  seconds: number,
): number | null {
  if (format === "png") return null;
  if (format === "wav") return (48_000 * 2 * 16 * seconds) / 8;
  const rate = format === "gif" ? 15 : fps;
  const picture = (PIXEL_BITS[format]?.[quality] ?? 0) * size.width * size.height * rate;
  return ((picture + (format === "gif" ? 0 : SOUND_BITS[quality])) * seconds) / 8;
}

export function fileSize(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 9.95e6) return `${Math.round(bytes / 1e5) / 10} MB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** What the person chose last, for every project in this browser. */
export type Choice = Pick<ExportSettings, "format" | "resolution" | "fps" | "quality"> & {
  evenLoudness: boolean;
};

/** Settings that suit where the video goes. The frame rate stays the project's own. */
export const PLACES: { value: string; label: string; hint: string; choice: Choice }[] = [
  {
    value: "social",
    label: "Social media",
    hint: "Full HD and even loudness, as most apps show it.",
    choice: { format: "mp4", resolution: 1080, quality: "standard", evenLoudness: true },
  },
  {
    value: "message",
    label: "Email or chat",
    hint: "A small file that sends quickly.",
    choice: { format: "mp4", resolution: 720, quality: "small", evenLoudness: true },
  },
  {
    value: "website",
    label: "Website",
    hint: "Loads fast in a browser. Takes longer to export.",
    choice: { format: "webm", resolution: 1080, quality: "standard", evenLoudness: true },
  },
  {
    value: "screen",
    label: "Big screen",
    hint: "4K in high quality. A large file.",
    choice: { format: "mp4", resolution: 2160, quality: "high", evenLoudness: true },
  },
];

/** The place these settings are for, or undefined when they are the person's own. */
export const placeOf = (choice: Choice) =>
  PLACES.find(
    ({ choice: c }) =>
      choice.fps === undefined &&
      c.format === choice.format &&
      c.resolution === choice.resolution &&
      c.quality === choice.quality &&
      c.evenLoudness === choice.evenLoudness,
  );

const KEY = "picassio.export";
const Saved = z.object({
  format: z.enum(["mp4", "webm", "gif", "mp3", "wav", "png"]),
  resolution: z.number().optional(),
  fps: z.literal(RATES).optional(),
  quality: z.enum(["small", "standard", "high"]).optional(),
  evenLoudness: z.boolean(),
}) satisfies z.ZodType<Choice>;

/** The first place, when nothing was saved or the browser gives back something else. */
export function lastChoice(): Choice {
  try {
    return Saved.parse(JSON.parse(localStorage.getItem(KEY)!));
  } catch {
    return PLACES[0]!.choice;
  }
}
export const rememberChoice = (choice: Choice) => localStorage.setItem(KEY, JSON.stringify(choice));
