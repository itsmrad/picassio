import { type ProjectDoc, projectDurationMs } from "@picassio/core";
import { z } from "zod";
import { AppError } from "../errors.ts";
import { BT709, type Size } from "./picture.ts";

export const ExportSettings = z.object({
  format: z.enum(["mp4", "webm", "gif", "mp3", "wav", "png"]),
  resolution: z
    .number()
    .int()
    .min(16)
    .max(4320)
    .optional()
    .describe("The shorter side in pixels, such as 1080, or 2160 for 4K. Else the project's."),
  fps: z
    .union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)])
    .optional(),
  quality: z.enum(["small", "standard", "high"]).default("standard"),
  startMs: z.number().int().min(0).default(0).describe("A png is the picture at this moment."),
  endMs: z.number().int().min(1).optional(),
  cover: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe("Makes a png the cover of the video: without captions, and with this title on it."),
  evenLoudness: z
    .boolean()
    .default(true)
    .describe("Brings the sound to -14 LUFS, the level social platforms play at."),
});
export type ExportSettings = z.infer<typeof ExportSettings>;
export type ExportFormat = ExportSettings["format"];

export const FORMATS: Record<ExportFormat, { kind: "video" | "audio" | "image"; mime: string }> = {
  mp4: { kind: "video", mime: "video/mp4" },
  webm: { kind: "video", mime: "video/webm" },
  gif: { kind: "video", mime: "image/gif" },
  mp3: { kind: "audio", mime: "audio/mpeg" },
  wav: { kind: "audio", mime: "audio/wav" },
  png: { kind: "image", mime: "image/png" },
};

const MAX_PIXELS = 8192 * 4352;
/** The H.264 encoder refuses more. */
const MAX_SIDE = 16_384;
const GIF_FPS = 15;
const GIF_SIZE = 480;
const GIF_MAX_SECONDS = 60;

export interface ExportPlan {
  size: Size;
  fps: number;
  /** Frame numbers on the timeline at `fps`. `to` is not included. */
  from: number;
  to: number;
}

/** Works out the exact frames and size, or says why these settings cannot work. */
export function planExport(doc: ProjectDoc, settings: ExportSettings): ExportPlan {
  const length = projectDurationMs(doc);
  if (!length) throw new AppError(422, "empty", "The timeline is empty. Add something to export.");
  const endMs = Math.min(settings.endMs ?? length, length);
  if (settings.startMs >= endMs) {
    throw new AppError(
      422,
      "empty_range",
      "That part of the timeline is empty. Pick another part.",
    );
  }
  const gif = settings.format === "gif";
  const fps = gif ? GIF_FPS : (settings.fps ?? doc.canvas.fps);
  // A picture is the frame that the preview shows at that moment. See `frameAt` there.
  const from =
    settings.format === "png"
      ? Math.floor(((settings.startMs + 0.6) * fps) / 1000)
      : Math.round((settings.startMs * fps) / 1000);
  // A clip's end is rounded to whole milliseconds, which must not add a frame.
  const to = Math.max(from + 1, Math.ceil(((endMs - 0.5) * fps) / 1000));

  if (gif && to - from > GIF_MAX_SECONDS * fps) {
    throw new AppError(
      422,
      "too_long",
      `A GIF can be up to ${GIF_MAX_SECONDS} seconds long. Pick a shorter part, or export a video.`,
    );
  }

  const { width, height } = doc.canvas;
  const short = Math.min(width, height);
  const wanted = settings.resolution ?? (gif ? Math.min(GIF_SIZE, short) : short);
  const even = (side: number) => 2 * Math.round((side * wanted) / short / 2);
  const size = { width: even(width), height: even(height) };
  if (size.width * size.height > MAX_PIXELS || Math.max(size.width, size.height) > MAX_SIDE) {
    throw new AppError(422, "too_large", "That is too large. Pick a smaller size.");
  }
  return { size, fps, from, to };
}

/**
 * Bits for each pixel at 720p: the mean of twelve films, from drawings to handheld nature shots.
 * The export dialog shows the same numbers.
 */
const PIXEL_BITS = {
  mp4: { small: 0.03, standard: 0.08, high: 0.125 },
  webm: { small: 0.037, standard: 0.06, high: 0.11 },
};

/** About how large the file gets. Busy pictures need up to four times as much. */
export function expectedBytes(plan: ExportPlan, { format, quality }: ExportSettings): number {
  const pixels = plan.size.width * plan.size.height;
  const seconds = (plan.to - plan.from) / plan.fps;
  if (format === "png") return pixels;
  if (format === "wav") return seconds * 192_000;
  const sound = (Number.parseInt(BITRATE[quality], 10) * 1000 * seconds) / 8;
  if (format === "mp3") return sound;
  if (format === "gif") return pixels * (plan.to - plan.from) * 0.36;
  // Larger frames need fewer bits for each pixel.
  const bits = PIXEL_BITS[format][quality] * ((1280 * 720) / pixels) ** 0.3;
  return (pixels * (plan.to - plan.from) * bits) / 8 + sound;
}

const CRF = {
  h264: { small: "27", standard: "19", high: "16" },
  vp9: { small: "37", standard: "30", high: "22" },
};

/** Larger than 4K. */
export const isHuge = ({ width, height }: Size) => width * height > 4096 * 2304;

// The encoder options in BT709 do not reach frames that arrive without a label.
const LABELS = "setparams=color_primaries=bt709:color_trc=bt709";
export const COLOURS = `scale=out_color_matrix=bt709:out_range=tv,${LABELS},setsar=1`;

/** Every part of a video uses the same arguments, so the parts can be joined as they are. */
export function pictureEncoder(
  settings: ExportSettings,
  { fps, size }: Pick<ExportPlan, "fps" | "size">,
  threads: number,
): string[] {
  const common = ["-an", "-threads", String(threads), "-g", String(2 * fps), ...BT709];
  if (settings.format === "webm") {
    return ["-vf", `${COLOURS},format=yuv420p`, "-c:v", "libvpx-vp9", ...common].concat(
      ["-crf", CRF.vp9[settings.quality], "-b:v", "0", "-row-mt", "1"],
      ["-deadline", "good", "-cpu-used", "4"],
    );
  }
  // A GIF is made from this in a second step, so it keeps full colour until then.
  const [pixels, crf] =
    settings.format === "gif" ? ["yuv444p", "8"] : ["yuv420p", CRF.h264[settings.quality]];
  // At 8K this saves a third of the memory and time of the encoder, for a file of the same size.
  const lean = isHuge(size) ? ["-bf", "0", "-refs", "1"] : [];
  return ["-vf", `${COLOURS},format=${pixels}`, "-c:v", "libx264", ...common, ...lean].concat(
    ["-preset", settings.quality === "high" ? "medium" : "veryfast", "-crf", crf],
    ["-video_track_timescale", String(fps * 1000)],
  );
}

const BITRATE = { small: "128k", standard: "192k", high: "320k" };

export function soundEncoder({ format, quality }: ExportSettings): string[] {
  if (format === "wav") return ["-c:a", "pcm_s16le", "-ar", "48000", "-rf64", "auto"];
  const codec = { webm: "libopus", mp3: "libmp3lame" }[format as string] ?? "aac";
  const rate = format === "webm" && quality === "high" ? "256k" : BITRATE[quality];
  return ["-c:a", codec, "-b:a", rate, "-ar", "48000"];
}
