import { COLOURS, type ExportSettings } from "./export-settings.ts";
import type { Ffmpeg } from "./ffmpeg.ts";
import { BT709, type Size } from "./picture.ts";

/**
 * Encoders in graphics chips, with constant-quality settings. Those of videotoolbox are measured to
 * look like our software settings.
 * shortcut: the other three are close by their scales only, measure them on a machine that has one.
 */
const CHIPS = {
  h264_videotoolbox: { small: ["-q:v", "52"], standard: ["-q:v", "66"], high: ["-q:v", "80"] },
  h264_nvenc: {
    small: ["-rc", "vbr", "-b:v", "0", "-cq", "30"],
    standard: ["-rc", "vbr", "-b:v", "0", "-cq", "23"],
    high: ["-rc", "vbr", "-b:v", "0", "-cq", "19"],
  },
  h264_qsv: {
    small: ["-global_quality", "29"],
    standard: ["-global_quality", "22"],
    high: ["-global_quality", "18"],
  },
  h264_vaapi: {
    small: ["-rc_mode", "CQP", "-qp", "28"],
    standard: ["-rc_mode", "CQP", "-qp", "21"],
    high: ["-rc_mode", "CQP", "-qp", "17"],
  },
};
export type Chip = keyof typeof CHIPS;

/** Those that made whole exports on a real chip. */
const PROVEN: Chip[] = ["h264_videotoolbox"];

/** The first encoder that can really encode a frame here, or null. Being listed proves nothing. */
export async function findChip(
  ffmpeg: Pick<Ffmpeg, "run">,
  allowed: "proven" | "all" | "off",
): Promise<Chip | null> {
  if (allowed === "off") return null;
  const frame = ["-f", "lavfi", "-i", "color=gray:s=1280x720:r=30", "-frames:v", "1"];
  for (const chip of allowed === "all" ? (Object.keys(CHIPS) as Chip[]) : PROVEN) {
    const works = await ffmpeg
      .run([...frame, ...chipEncoder(chip, "standard", 30), "-f", "null", "-"], {
        timeoutMs: 10_000,
      })
      .then(
        () => true,
        () => false,
      );
    if (works) return chip;
  }
  return null;
}

/** At 1080p, our fast software setting is limited by drawing, and looks better at the same size. */
export const isWorthChip = ({ format, quality }: ExportSettings, { width, height }: Size) =>
  format === "mp4" && (quality === "high" || width * height > 1920 * 1080);

/** The same picture, colours, and times as `pictureEncoder` gives. */
export function chipEncoder(chip: Chip, quality: ExportSettings["quality"], fps: number): string[] {
  const vaapi = chip === "h264_vaapi";
  const pixels = vaapi ? "nv12,hwupload" : "nv12";
  return [
    ...(vaapi ? ["-vaapi_device", "/dev/dri/renderD128"] : []),
    ...["-vf", `${COLOURS},format=${pixels}`, "-c:v", chip, ...CHIPS[chip][quality]],
    ...["-an", "-g", String(2 * fps), ...BT709, "-video_track_timescale", String(fps * 1000)],
  ];
}
