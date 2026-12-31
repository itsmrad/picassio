import {
  type Clip,
  clipEnd,
  isSourced,
  isVisual,
  type Phrase,
  type ProjectDoc,
  phrases,
  projectDurationMs,
  type Track,
} from "@picassio/core";
import { readGraphic, TEMPLATES } from "@picassio/graphics";
import type { EditSession } from "./session.ts";
import { sec, span } from "./time.ts";

/** A project as short text. Only what differs from normal is mentioned, to keep it cheap to read. */

/** Names are written by people. In quotes and on one line, they cannot pass for anything else. */
export const quoted = (name: string, most = 500) =>
  JSON.stringify(cutTo(name, most).replace(/[\u0085\u2028\u2029]/g, " "));

export const oneLine = (text: string) => text.replace(/[\s\u0085]+/g, " ");
export const cutTo = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}...` : text;

const MAX_CLIPS = 60;
const MAX_MARKERS = 200;
/** In characters. Far more than an ordinary project needs, but a project can come from anybody. */
const MAX_PROJECT = 60_000;
/** Sent with every message, so it is short. `read_transcript` gives far more. */
const FIRST_TRANSCRIPT = 6000;
/** Most main clips to list after an edit. More cost more to read than they save. */
const MAX_LISTED = 12;

export function projectView(session: EditSession, from = 0, to = Number.POSITIVE_INFINITY): string {
  const { doc, name } = session;
  const { width, height, fps, background } = doc.canvas;
  const lines = [
    `${quoted(name)} ${width}x${height} ${fps}fps, ${sec(session.durationMs)}s long${background === "#000000" ? "" : `, background ${background}`}`,
    "Tracks, bottom to top:",
  ];
  for (const track of doc.tracks) {
    const clips = track.clips.filter((c) => clipEnd(c) > from && c.startMs < to);
    lines.push(trackLine(session, track, clips.length));
    if (track.role === "captions") continue;
    for (const clip of clips.slice(0, MAX_CLIPS)) lines.push(`  ${clipLine(session, clip)}`);
    if (clips.length > MAX_CLIPS) {
      lines.push(
        `  ... ${clips.length - MAX_CLIPS} more from ${sec(clips[MAX_CLIPS]!.startMs)}s. Read a time range to see them.`,
      );
    }
  }
  if (doc.markers.length) {
    const markers =
      doc.markers.length > MAX_MARKERS
        ? doc.markers.filter((m) => m.atMs >= from && m.atMs <= to)
        : doc.markers;
    const names = markers.slice(0, MAX_MARKERS).map((m) => `${sec(m.atMs)} ${quoted(m.name)}`);
    const more = markers.length - names.length;
    if (more > 0) names.push(`... ${more} more. Read a time range to see them.`);
    lines.push(`Markers: ${names.join(", ")}`);
  }
  const dark = withoutPicture(doc).map(([start, end]) => span(start, end));
  if (dark.length) lines.push(`Somebody speaks, but there is no picture, at: ${dark.join(", ")}`);
  const unheard = session.unheard();
  if (unheard) lines.push(`Words of the voice that no clip plays: ${unheard}`);
  const { ducking, masterGainDb } = doc.audio;
  lines.push(
    `Sound: music ${ducking.enabled ? `drops ${-ducking.amountDb}dB under speech` : "does not drop under speech"}${masterGainDb ? `, everything ${signed(masterGainDb)}dB` : ""}`,
  );
  const used = new Set(
    doc.tracks.flatMap((t) => t.clips.map((c) => ("assetId" in c ? c.assetId : ""))),
  );
  const files = session.library.filter((a) => a.source !== "export").slice(0, 40);
  if (files.length) {
    lines.push("Files:");
    for (const a of files) {
      lines.push(
        `  ${session.assets.of(a.id)} ${a.kind} ${quoted(a.name)}${a.durationMs ? ` ${sec(a.durationMs)}s` : ""}${a.width ? ` ${a.width}x${a.height}` : ""}${used.has(a.id) ? "" : " (not used)"}${a.status === "ready" ? "" : ` (${a.status})`}${a.kind !== "image" && a.hasAudio && !a.transcript ? " (no transcript)" : ""}`,
      );
    }
  }
  const text = lines.join("\n");
  if (text.length <= MAX_PROJECT) return text;
  const whole = text.slice(0, text.lastIndexOf("\n", MAX_PROJECT));
  return `${whole}\n... This is not all. Read a time range to see the rest.`;
}

/** Whether something on a track of this kind can be heard or seen. */
export const isUsed = ({ tracks }: ProjectDoc, role: Track["role"]) =>
  tracks.some((t) => t.role === role && !t.muted && !t.hidden && t.clips.length > 0);

/** Words or a picture at the very end, and not only the last shot. */
export function endsWithCard(doc: ProjectDoc) {
  const end = projectDurationMs(doc) - DARK_MS;
  return doc.tracks
    .filter((t) => !t.hidden && ["main", "overlay"].includes(t.role))
    .some((t) => t.clips.some((c) => isVisual(c) && c.type !== "video" && clipEnd(c) >= end));
}

/** Shorter ones are not seen, or are meant. */
const DARK_MS = 500;
/** Where a voice speaks over an empty picture. */
export function withoutPicture({ tracks }: ProjectDoc): [number, number][] {
  const spans = (roles: string[]) =>
    tracks
      .filter((t) => roles.includes(t.role) && !t.hidden && !t.muted)
      .flatMap((t) => t.clips.map((c): [number, number] => [c.startMs, clipEnd(c)]));
  const seen = tracks
    .filter((t) => !t.hidden && ["main", "overlay"].includes(t.role))
    .flatMap((t) => t.clips.filter((c) => isVisual(c) && c.type !== "text"))
    .map((c): [number, number] => [c.startMs, clipEnd(c)])
    .sort((a, b) => a[0] - b[0]);
  const dark: [number, number][] = [];
  for (const [from, to] of spans(["voice"]).sort((a, b) => a[0] - b[0])) {
    let at = Math.max(from, dark.at(-1)?.[1] ?? 0);
    for (const [start, end] of [...seen, [to, to]] as [number, number][]) {
      const until = Math.min(start, to);
      if (until - at > DARK_MS) dark.push([at, until]);
      at = Math.max(at, end);
    }
  }
  return dark;
}

function trackLine(session: EditSession, track: Track, count: number) {
  const notes = [
    track.muted && "muted",
    track.hidden && "hidden",
    track.locked && "locked",
    track.gainDb && `${signed(track.gainDb)}dB`,
  ].filter(Boolean);
  const label = `${session.tracks.of(track.id)} (${track.role}${notes.length ? `, ${notes.join(", ")}` : ""})`;
  if (track.role === "captions" && track.captionStyle && count) {
    const { text, highlight, highlightColor, y, wordsPerCue } = track.captionStyle;
    return `${label}: ${count} captions, ${wordsPerCue} words each, font ${quoted(text.font)} ${text.color} size ${text.size}, highlight ${highlight} ${highlightColor}, height ${y}`;
  }
  return `${label}:${count ? "" : " empty"}`;
}

/** What a graphic says, without its icons and files. */
const wordsIn = (value: unknown, key = ""): string[] => {
  if (typeof value === "string") return /^(cue|icon|image)$/.test(key) ? [] : [value];
  if (typeof value === "number") return [String(value)];
  if (typeof value !== "object" || !value) return [];
  return Object.entries(value).flatMap(([name, item]) =>
    wordsIn(item, Array.isArray(value) ? key : name),
  );
};

export function clipLine(session: EditSession, clip: Clip): string {
  const parts = [`${session.clips.of(clip.id)} ${clip.type}`];
  if (clip.type === "text") parts.push(quoted(clip.text.slice(0, 80)));
  else if (clip.type === "graphic") {
    const { template, content } = clip.graphic;
    const name = String(template);
    // One that we do not know can be any text.
    parts.push(Object.hasOwn(TEMPLATES, name) ? name : quoted(name, 40));
    parts.push(quoted(wordsIn(content).join(" / ").slice(0, 80)));
    if (!readGraphic(clip.graphic)) parts.push("(CANNOT BE SHOWN, stays empty: replace it)");
  } else if ("assetId" in clip) {
    parts.push(quoted(session.doc.assets[clip.assetId]?.name ?? clip.name));
  }
  parts.push(span(clip.startMs, clipEnd(clip)));
  if (isSourced(clip)) {
    if (clip.inMs) parts.push(`from ${sec(clip.inMs)} of file`);
    if (clip.speed !== 1) parts.push(`speed ${clip.speed}`);
    if (clip.muted) parts.push("muted");
    if (clip.gainDb) parts.push(`${signed(clip.gainDb)}dB`);
    const what = isVisual(clip) && clip.transform.keyframes.opacity?.length ? "" : "sound ";
    if (clip.fadeInMs) parts.push(`${what}fades in ${sec(clip.fadeInMs)}`);
    if (clip.fadeOutMs) parts.push(`${what}fades out ${sec(clip.fadeOutMs)}`);
  }
  if (clip.type !== "caption" && isVisual(clip)) {
    if (clip.transitionIn)
      parts.push(`${clip.transitionIn.type} ${sec(clip.transitionIn.durationMs)}`);
    const { x, y, scale, opacity, fit, rotation, keyframes } = clip.transform;
    if (x !== 0.5 || y !== 0.5) parts.push(`at ${x},${y}`);
    if (scale !== 1) parts.push(`scale ${scale}`);
    if (rotation) parts.push(`rotated ${rotation}`);
    if (opacity !== 1) parts.push(`opacity ${opacity}`);
    if (fit === "cover") parts.push("fills frame");
    if (Object.keys(keyframes).length) parts.push(`animated ${Object.keys(keyframes).join(",")}`);
    const looks = Object.entries(clip.color).filter(([, v]) => v !== 0);
    if (looks.length) parts.push(looks.map(([k, v]) => `${k} ${v}`).join(", "));
    if ("removeColor" in clip && clip.removeColor) {
      const { color, amount, softness, spill } = clip.removeColor;
      parts.push(
        `${color} is see-through (amount ${amount}, softness ${softness}, spill ${spill})`,
      );
    }
  }
  return parts.join(" ");
}

export const mainTrack = ({ doc }: EditSession) =>
  doc.tracks.find((t) => t.role === "main")?.clips ?? [];

/** Where the main clips are now, if an edit moved them. Saves reading the project again. */
export function mainClipsSince(before: Clip[], session: EditSession): string {
  const old = new Map(before.map((c) => [c.id, c]));
  /** How far a clip moved. Undefined if it is new, or longer or shorter than it was. */
  const moved = (clip: Clip) => {
    const was = old.get(clip.id);
    return was?.durationMs === clip.durationMs ? clip.startMs - was.startMs : undefined;
  };
  const clips = mainTrack(session);
  const changed = clips.filter((c) => moved(c) !== 0);
  if (!clips.length || (!changed.length && clips.length === before.length)) return "";
  const list = (some: Clip[]) => some.map((c) => `  ${clipLine(session, c)}`).join("\n");
  if (clips.length <= MAX_LISTED) return `\nMain track now:\n${list(clips)}`;
  if (!changed.length) return "";
  const text = `\nChanged on the main track, with their new times:\n${list(changed.slice(0, MAX_LISTED))}`;
  const rest = changed.slice(MAX_LISTED);
  if (!rest.length) return text;
  const by = moved(rest[0]!);
  const together = by !== undefined && rest.every((c) => moved(c) === by);
  return `${text}\n  and ${rest.length} more from ${sec(rest[0]!.startMs)}s, ${together ? `moved by ${signed(by / 1000)}s` : "moved or cut. read_project shows them"}`;
}

/** A video can say anything, but not end the part of a text that marks it as material. */
export const contained = (text: string) =>
  text.replace(
    /<(?=\s*\/?\s*(project|transcript|subject|your_last_actions|already_done|already_made|already_exported|finished|missing|not_placed|can_make|plan))/gi,
    "(",
  );

/**
 * For tools that answer with what is said. It is not in quotes, because models then take a sentence
 * for the name of a file.
 */
export const spoken = (lines: string) => `<transcript>\n${contained(lines)}\n</transcript>`;

/** What is said, one line per phrase with its start time. */
export function transcriptView(
  session: EditSession,
  {
    from = 0,
    to = Number.POSITIVE_INFINITY,
    size: most = FIRST_TRANSCRIPT,
    mark = (lines: string) => lines,
  } = {},
) {
  const words = session.words().filter((w) => w.endMs > from && w.startMs < to);
  if (!words.length) return "Nothing is transcribed here.";
  const lines: string[] = [];
  let size = 0;
  let note = "";
  for (const phrase of phrases(words)) {
    const line = phraseLine(phrase);
    size += line.length;
    if (size > most) {
      const end = words.at(-1)!.endMs;
      note = `\n... This is not all: people speak until ${sec(end)}s. Before you choose parts of the whole video, call read_transcript from ${sec(phrase.startMs)}.`;
      break;
    }
    lines.push(line);
  }
  return mark(lines.join("\n")) + note;
}

/** Always one line, whatever a transcript holds. */
const phraseLine = ({ startMs, endMs, text }: Phrase) =>
  `[${span(startMs, endMs)}] ${oneLine(text)}`;
export const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
