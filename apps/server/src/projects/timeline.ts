import {
  type Clip,
  type ClipOf,
  clipEnd,
  type ProjectDoc,
  type Track,
  Transform,
} from "@picassio/core";

/** A media file beside the timeline file. */
export interface MediaFile {
  /** Address relative to the timeline file. */
  url: string;
  /** Frames per second of the source. null for sound and pictures. */
  fps: number | null;
}
export type MediaFiles = ReadonlyMap<string, MediaFile>;

/** What stands at one place of a track, in whole frames. Pieces follow each other without a hole. */
export interface Piece {
  clip: Clip | null;
  start: number;
  frames: number;
  /** Frames the transition from the piece before takes. */
  fade: number;
}

export const toFrames = (ms: number, fps: number) => Math.round((ms * fps) / 1000);

/** The length of a file, with its last frame even when only a part of that is there. */
export const fileFrames = (ms: number, fps: number) => Math.ceil((ms * fps) / 1000);

/** The frame of the file where a clip starts: earlier when rounding would run past the file's end. */
export const startFrame = (inMs: number, fileMs: number, frames: number, fps: number) =>
  Math.max(0, Math.min(toFrames(inMs, fps), Math.floor(fileFrames(fileMs, fps) - frames)));

/** A track as pieces and gaps. A clip shorter than half a frame can have no length, and is left out. */
export function pieces(track: Track, fps: number): Piece[] {
  const found: Piece[] = [];
  let at = 0;
  for (const clip of track.clips) {
    const start = toFrames(clip.startMs, fps);
    const frames = toFrames(clipEnd(clip), fps) - start;
    if (frames === 0) continue;
    if (start > at) found.push({ clip: null, start: at, frames: start - at, fade: 0 });
    const transition = "transitionIn" in clip ? clip.transitionIn : null;
    const fade = transition ? Math.min(frames, toFrames(transition.durationMs, fps)) : 0;
    found.push({ clip, start, frames, fade });
    at = start + frames;
  }
  return found;
}

export const picturesOf = (doc: ProjectDoc) =>
  doc.tracks.filter((track) => track.kind === "visual" && track.role !== "captions");
export const soundsOf = (doc: ProjectDoc) => doc.tracks.filter((track) => track.kind === "audio");

export const isAudible = (doc: ProjectDoc, clip: Clip): clip is ClipOf<"video"> =>
  clip.type === "video" && !!doc.assets[clip.assetId]?.hasAudio;

/** Clip, track, and project volume in one, because the formats have a volume only for clips. */
export const gainOf = (doc: ProjectDoc, track: Track, clip: { gainDb: number }) =>
  Math.round((clip.gainDb + track.gainDb + doc.audio.masterGainDb) * 100) / 100;

const PLAIN = JSON.stringify({ ...Transform.parse({}), fit: null });

/** What another editor will not show, in words for the person who opens the files there. */
export function leftOut(doc: ProjectDoc, media: MediaFiles): string[] {
  const { fps } = doc.canvas;
  const clips = doc.tracks.flatMap((track) => track.clips);
  const count = (test: (clip: Clip) => boolean) => clips.filter(test).length;
  const line = (number: number, one: string, many: string, rest: string) =>
    number ? [`${number} ${number === 1 ? one : many}: ${rest}`] : [];
  const missing = Object.values(doc.assets).filter(({ id }) => !media.has(id));
  return [
    ...missing.map(({ name }) => `The file "${name}" could not be found. Its place is empty.`),
    ...line(
      count((c) => c.type === "graphic"),
      "graphic",
      "graphics",
      "their places are empty. Export them as video, and put them there.",
    ),
    ...line(
      count((c) => c.type === "caption"),
      "caption",
      "captions",
      "the words of captions that are shown are in captions.srt, without their look.",
    ),
    ...line(
      count((c) => c.type === "text"),
      "text",
      "texts",
      "the words are there. Font, size, and colour are only in timeline.fcpxml. Animation, outline, shadow, and box are left out.",
    ),
    ...line(
      count((c) => "transform" in c && JSON.stringify({ ...c.transform, fit: null }) !== PLAIN),
      "clip",
      "clips",
      "position, size, turning, cropping, see-through, blurred edges, and movement are left out.",
    ),
    ...line(
      count((c) => c.type !== "text" && "transform" in c && c.transform.fit === "cover"),
      "clip",
      "clips",
      "filling the whole picture is only in timeline.fcpxml.",
    ),
    ...line(
      count((c) => "color" in c && Object.values(c.color).some(Boolean)),
      "clip",
      "clips",
      "colour changes, blur, and grain are left out.",
    ),
    ...line(
      count((c) => "removeColor" in c && !!c.removeColor),
      "clip",
      "clips",
      "a colour made see-through, such as green, is there again.",
    ),
    ...line(
      count((c) => "gainDb" in c && c.fadeInMs + c.fadeOutMs > 0),
      "clip",
      "clips",
      "sound that fades in or out is left out.",
    ),
    ...line(
      count((c) => "transitionIn" in c && !!c.transitionIn && c.transitionIn.type !== "crossfade"),
      "transition",
      "transitions",
      "timeline.otio has only their names. In timeline.fcpxml they are crossfades.",
    ),
    ...line(
      count((c) => "transitionIn" in c && !!c.transitionIn),
      "transition",
      "transitions",
      "in timeline.fcpxml they are in the middle of the cut, and only between two clips that touch.",
    ),
    ...line(
      count((c) => toFrames(clipEnd(c), fps) === toFrames(c.startMs, fps)),
      "clip",
      "clips",
      "shorter than a frame, and left out.",
    ),
    ...(clips.some((c) => "gainDb" in c)
      ? [
          "Volumes are plain in timeline.fcpxml. In timeline.otio they are notes that few programs read.",
        ]
      : []),
    ...(doc.audio.ducking.enabled && doc.tracks.some((t) => t.role === "music" && t.clips.length)
      ? ["Music that gets quieter while someone speaks is left out."]
      : []),
  ];
}
