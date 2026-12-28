import type { AssetKind } from "@picassio/core";

export interface VideoInfo {
  /** Index among all streams, for `-map 0:<index>`. */
  index: number;
  codec: string;
  /** Size as people see it: rotation and pixel shape applied. */
  width: number;
  height: number;
  /** Steady rate we play it at, as FFmpeg writes it: "30000/1001". See `steadyRate`. */
  rate: string;
  fps: number;
  /** FFmpeg names of the colours, when they need to be brought into the normal range. */
  hdr: { transfer: string; primaries: string; matrix: string; range: string } | null;
  /** Colour matrix to assume, because the file does not say, or names one FFmpeg cannot convert. */
  assumeMatrix: "bt709" | "smpte170m" | null;
  /** It can have see-through parts. */
  transparent: boolean;
}

export interface AudioInfo {
  index: number;
  codec: string;
  channels: number;
  sampleRate: number;
}

export interface MediaInfo {
  /** null when there is nothing to see or hear. */
  kind: AssetKind | null;
  /** FFmpeg's name for the container, such as "mov,mp4,m4a,3gp,3g2,mj2". */
  format: string;
  /** From the file itself, so it can be trusted when serving the file. */
  mimes: string[];
  /** 0 when unknown, and for images. */
  durationMs: number;
  video: VideoInfo | null;
  audio: AudioInfo | null;
  /** The first picture that comes with a sound file. */
  cover: { index: number; width: number; height: number } | null;
}

interface Stream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  pix_fmt?: string;
  tags?: Record<string, string>;
  color_transfer?: string;
  color_space?: string;
  color_primaries?: string;
  color_range?: string;
  channels?: number;
  sample_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}
interface Probe {
  streams?: Stream[];
  format?: {
    format_name?: string;
    duration?: string;
    start_time?: string;
    tags?: Record<string, string>;
  };
}
interface Frame {
  side_data_list?: { rotation?: number }[];
}

/** `frames`: the first two frames, for formats that hold pictures. */
export function readProbe(probe: Probe, frames: Frame[]): MediaInfo {
  const streams = probe.streams ?? [];
  const format = probe.format?.format_name ?? "";
  const cover = streams.find((s) => s.disposition?.attached_pic === 1 && s.width && s.height);
  const picture = streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic && s.width,
  );
  const sound = streams.find((s) => s.codec_type === "audio" && s.codec_name && s.channels);

  const still = picture && isStill(format, probe.format?.tags?.major_brand, frames.length);
  const kind = picture ? (still ? "image" : "video") : sound ? "audio" : null;
  const rotation = [...(picture?.side_data_list ?? []), ...(frames[0]?.side_data_list ?? [])].find(
    (d) => d.rotation !== undefined,
  )?.rotation;
  // We play from the first picture or sound. When that comes late, most Matroska files count the
  // time before it. Some do not: `probe` and `ingest` put those right.
  const skipped = format.startsWith("matroska") ? Number(probe.format?.start_time ?? 0) : 0;
  const stated = Number(probe.format?.duration ?? picture?.duration ?? 0) - Math.max(0, skipped);

  return {
    kind,
    format,
    mimes: kind ? mimesFor(kind, format, probe.format?.tags?.major_brand, picture, sound) : [],
    durationMs: still || !(stated > 0) ? 0 : Math.round(stated * 1000),
    video: picture ? readVideo(picture, rotation ?? 0) : null,
    audio: sound
      ? {
          index: sound.index,
          codec: sound.codec_name!,
          channels: sound.channels!,
          sampleRate: Number(sound.sample_rate),
        }
      : null,
    cover: cover ? { index: cover.index, width: cover.width!, height: cover.height! } : null,
  };
}

const MATRICES = ["bt709", "fcc", "bt470bg", "smpte170m", "smpte240m", "bt2020nc", "gbr"];

function readVideo(stream: Stream, rotation: number): VideoInfo {
  const width = Math.max(1, Math.round(stream.width! * pixelShape(stream.sample_aspect_ratio)));
  const height = stream.height!;
  const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  const rate = steadyRate(stream.r_frame_rate, stream.avg_frame_rate);
  const label = (value?: string) =>
    value && !["unknown", "reserved"].includes(value) ? value : null;
  const transfer = stream.color_transfer ?? "";
  const matrix = MATRICES.find((name) => name === stream.color_space);
  return {
    index: stream.index,
    codec: stream.codec_name ?? "unknown",
    width: turned ? height : width,
    height: turned ? width : height,
    rate,
    fps: toNumber(rate),
    // Some files name only the brightness curve. The rest is then what HDR video always uses.
    hdr: ["smpte2084", "arib-std-b67"].includes(transfer)
      ? {
          transfer,
          primaries: label(stream.color_primaries) ?? "bt2020",
          matrix: matrix ?? "bt2020nc",
          range: label(stream.color_range) ?? "tv",
        }
      : null,
    // Players assume the same: old colours for small pictures, new ones for HD.
    assumeMatrix: matrix ? null : Math.min(width, height) >= 720 ? "bt709" : "smpte170m",
    // WebM keeps transparency beside the picture, and says so only in this tag.
    transparent:
      /^(yuva|gbrap|rgba|bgra|argb|abgr|ya\d|pal8)/.test(stream.pix_fmt ?? "") ||
      (stream.tags?.alpha_mode ?? stream.tags?.ALPHA_MODE) === "1",
  };
}

/** Width of a pixel by its height. Far from 1, it is a mistake or a trick. */
function pixelShape(ratio = "") {
  const [width = 0, height = 0] = ratio.split(":").map(Number);
  const shape = width / height;
  return shape >= 0.1 && shape <= 10 ? shape : 1;
}

const toNumber = (rate = "") => {
  const [a = 0, b = 1] = rate.split("/").map(Number);
  return a && b ? a / b : 0;
};

/**
 * Phones and screen recorders vary their frame rate. Everything here plays a file at one steady rate
 * instead, so that the preview and the export pick the same frame for the same moment.
 */
export function steadyRate(declared?: string, average?: string): string {
  const exact = toNumber(declared);
  const mean = toNumber(average);
  if (exact >= 1 && exact <= 60 && exact >= mean * 0.99) return declared!;
  if (!mean) return "30/1";
  return `${[24, 25, 30, 50, 60].find((fps) => fps >= mean * 0.98) ?? 60}/1`;
}

const isAvif = (brand?: string) => brand === "avif" || brand === "avis";

function isStill(format: string, brand: string | undefined, frames: number) {
  if (format === "gif") return frames < 2;
  // shortcut: a moving WebP or PNG shows its first picture only, until somebody needs them to move.
  return /^image2|^jpeg_mpf$|_pipe$|^webp_anim$/.test(format) || isAvif(brand);
}

const IMAGE_MIMES: Record<string, string> = {
  mjpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  webp_anim: "image/webp",
  gif: "image/gif",
  av1: "image/avif",
};

/** Types this content may be served as. Empty: a combination we do not accept. */
function mimesFor(
  kind: AssetKind,
  format: string,
  brand: string | undefined,
  picture: Stream | undefined,
  sound: Stream | undefined,
): string[] {
  if (kind === "image") return [IMAGE_MIMES[picture?.codec_name ?? ""] ?? []].flat();
  if (kind === "video") {
    if (format === "gif") return ["image/gif"];
    if (format.includes("mp4")) {
      return brand?.startsWith("qt")
        ? ["video/quicktime", "video/mp4"]
        : ["video/mp4", "video/quicktime"];
    }
    const web =
      ["vp8", "vp9", "av1"].includes(picture?.codec_name ?? "") &&
      (!sound || ["opus", "vorbis"].includes(sound.codec_name ?? ""));
    if (format.includes("matroska")) {
      return web ? ["video/webm", "video/x-matroska"] : ["video/x-matroska"];
    }
    return [];
  }
  if (format.includes("mp4")) return ["audio/mp4", "audio/x-m4a"];
  if (format.includes("matroska")) return ["audio/webm"];
  return (
    {
      mp3: ["audio/mpeg"],
      aac: ["audio/aac"],
      wav: ["audio/wav", "audio/x-wav"],
      ogg: ["audio/ogg"],
      flac: ["audio/flac"],
    }[format] ?? []
  );
}
