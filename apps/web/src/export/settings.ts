import type { ProjectDoc } from "@picassio/core";
import type { InferRequestType } from "hono/client";
import { clock } from "../dock/asset-card.tsx";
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

// shortcut: typical bits for each pixel of filmed video. Drawings come out smaller and grain comes
// out larger. Use the sizes of earlier exports when people ask for a closer number.
const PIXEL_BITS: Partial<Record<Format, Record<Quality, number>>> = {
  mp4: { small: 0.05, standard: 0.12, high: 0.22 },
  webm: { small: 0.03, standard: 0.06, high: 0.11 },
  gif: { small: 1.5, standard: 1.5, high: 1.5 },
};
const SOUND_BITS: Record<Quality, number> = { small: 128e3, standard: 192e3, high: 320e3 };

/** About how large the file will be, in bytes. null when there is no telling. */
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
  if (bytes < 1e9) return `${Math.round(bytes / 1e5) / 10} MB`.replace(/(\d{2,})\.\d/, "$1");
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** What the person chose last, for every project in this browser. */
export type Choice = Pick<ExportSettings, "format" | "resolution" | "fps" | "quality"> & {
  evenLoudness: boolean;
};
const KEY = "picassio.export";
const USUAL: Choice = { format: "mp4", quality: "standard", evenLoudness: true };
export const lastChoice = (): Choice => ({
  ...USUAL,
  ...JSON.parse(localStorage.getItem(KEY) ?? "{}"),
});
export const rememberChoice = (choice: Choice) => localStorage.setItem(KEY, JSON.stringify(choice));
