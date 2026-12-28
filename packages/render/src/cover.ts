import { Clip, type ProjectDoc, Track } from "@picassio/core";
import { type GraphicSpec, THEMES } from "@picassio/graphics";

/** The look of the graphics already in the project, so that new ones match. */
export function themeOf(doc: ProjectDoc): GraphicSpec["theme"] {
  const graphics = doc.tracks.flatMap((t) => t.clips.filter((c) => c.type === "graphic"));
  const theme = graphics.at(-1)?.graphic.theme as GraphicSpec["theme"] | undefined;
  return theme ?? Object.keys(THEMES)[0]!;
}

/** A word that comes and goes with a sound is half there on a picture that stands still. */
const FLASHES_MS = 1000;

/** The project as its cover shows it at a moment: without captions, and with a title on top. */
export function withCover(doc: ProjectDoc, title: string, atMs: number): ProjectDoc {
  const stays = (one: Clip) => one.type !== "text" || one.durationMs > FLASHES_MS;
  const tracks = doc.tracks
    .filter((track) => track.role !== "captions")
    .map((track) => ({ ...track, clips: track.clips.filter(stays) }));
  if (!title.trim()) return { ...doc, tracks };
  const clip = Clip.parse({
    type: "graphic",
    id: "clip_cover",
    // Begins a little earlier, because an export rounds the moment to a frame.
    startMs: Math.max(0, Math.round(atMs) - 1000),
    durationMs: 2000,
    // The middle of the animation: all has arrived, and nothing has left.
    offsetMs: 4000,
    lengthMs: 10_000,
    graphic: { template: "title", content: { title }, theme: themeOf(doc), ground: "none" },
  });
  const track = { id: "trk_cover", kind: "visual", role: "overlay", name: "Cover", clips: [clip] };
  return { ...doc, tracks: [...tracks, Track.parse(track)] };
}
