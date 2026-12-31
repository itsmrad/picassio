import { type Canvas, clipEnd, findClip, framesToDecimals, type ProjectDoc } from "@picassio/core";
import type { Attachment } from "./types.ts";

/** `1:05.2`. Tenths only when they say something. */
export function clock(ms: number): string {
  const tenths = Math.round(ms / 100);
  const seconds = Math.floor(tenths / 10);
  const rest = tenths % 10 ? `.${tenths % 10}` : "";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${rest}`;
}

/**
 * The other way round. Also takes plain seconds, such as `12.5`, and the preview's times, with two
 * digits for the frame. null when it is not a time.
 */
export function readClock(text: string, canvas: Pick<Canvas, "fps">): number | null {
  const time = framesToDecimals(text.trim(), canvas);
  const match = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)$/.exec(time);
  if (!match) return null;
  const [, hours = 0, minutes = 0, seconds] = match;
  return Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
}

export function lasted(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A cost people can read. Small ones are not rounded to nothing. */
export function dollars(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.001) return "under $0.001";
  if (usd < 0.1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

const MOST_LETTERS = 8000;
const MOST_CLIPS = 500;
/** What to say about more clips than the server takes with a message, or null. */
export function tooMany(attachments: Attachment[]): string | null {
  const clips = attachments.reduce((n, a) => n + (a.type === "clips" ? a.clipIds.length : 0), 0);
  if (clips <= MOST_CLIPS) return null;
  return `Select up to ${MOST_CLIPS} clips, or attach a part of the video instead.`;
}

/** What to say about a message the server would refuse for its length, or null. */
export function tooLong(text: string): string | null {
  const over = text.trim().length - MOST_LETTERS;
  if (over <= 0) return null;
  return `This is ${over.toLocaleString("en")} letters too long. Shorten it, or send it in parts.`;
}

const KIND = {
  video: "Video",
  image: "Picture",
  audio: "Sound",
  text: "Text",
  caption: "Caption",
  graphic: "Graphic",
};

export function clipName(doc: ProjectDoc, clipId: string): string | null {
  const clip = findClip(doc, clipId)?.clip;
  if (!clip) return null;
  if (clip.name) return clip.name;
  if ("assetId" in clip) return doc.assets[clip.assetId]?.name ?? KIND[clip.type];
  if (clip.type === "text") return clip.text.split("\n")[0]!;
  if (clip.type === "caption") return clip.words.map((w) => w.text).join(" ");
  return KIND[clip.type];
}

export function attachmentName(
  doc: ProjectDoc,
  files: { id: string; name: string }[],
  attachment: Attachment,
): string {
  if (attachment.type === "file")
    return files.find((f) => f.id === attachment.assetId)?.name ?? "A file";
  if (attachment.type === "range")
    return `${clock(attachment.startMs)} to ${clock(attachment.endMs)}`;
  const { clipIds } = attachment;
  if (clipIds.length > 1) return `${clipIds.length} clips`;
  return clipName(doc, clipIds[0]!) ?? "A removed clip";
}

export const countChanges = (count: number) => (count === 1 ? "1 change" : `${count} changes`);

/** The clips that are still there, and the time they cover. */
export function whereIs(doc: ProjectDoc, clipIds: string[]) {
  const clips = clipIds.flatMap((id) => findClip(doc, id)?.clip ?? []);
  if (!clips.length) return null;
  return {
    clipIds: clips.map((c) => c.id),
    startMs: Math.min(...clips.map((c) => c.startMs)),
    endMs: Math.max(...clips.map(clipEnd)),
  };
}

/** Where a link leads. Its words can come from somebody's file and name another site. */
export function siteOf(href = "") {
  const url = URL.canParse(href, location.href) ? new URL(href, location.href) : null;
  return url?.host || href;
}

/** A link of ours, which the assistant is given to pass on. */
export const isSettings = (href = "") => href.startsWith("/settings/");

const MADE = { video: "clip", image: "picture", audio: "sound" } as Record<string, string>;
/** While files for a plan are being made. Some of them may not be in the list yet. */
export function beingMade(count: number, files: { kind: string; status: string }[]): string {
  const kinds = new Set(files.map((file) => file.kind));
  const [kind] = kinds;
  const what = (files.length === count && kinds.size === 1 && MADE[kind!]) || "file";
  if (count === 1) return `1 ${what} is being made. I go on by myself when it is ready.`;
  const ready = files.filter((file) => file.status === "ready").length;
  const now = ready
    ? `${ready} of ${count} ${what}s are ready`
    : `${count} ${what}s are being made`;
  return `${now}. I go on by myself when all are ready.`;
}
