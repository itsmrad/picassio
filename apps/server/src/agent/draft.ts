import {
  applyOps,
  type Clip,
  clipEnd,
  isFree,
  newId,
  type Op,
  OpError,
  type OpInput,
  Op as OpSchema,
  type ProjectDoc,
  projectDurationMs,
  Track,
  type TrackRole,
} from "@picassio/core";
import type { Range } from "./speech.ts";

/** Builds an edit out of several operations, where later ones depend on what earlier ones did. */
export class Draft {
  doc: ProjectDoc;
  readonly ops: Op[] = [];

  constructor(doc: ProjectDoc) {
    this.doc = doc;
  }

  do(...inputs: OpInput[]) {
    for (const input of inputs) {
      const op = OpSchema.parse(input);
      this.doc = applyOps(this.doc, [op]);
      this.ops.push(op);
    }
  }

  /** Cuts out time from every track. Takes the last range first, so the others stay in place. */
  removeTime(ranges: Range[]) {
    for (const [startMs, endMs] of [...ranges].reverse()) {
      this.do({ type: "range.delete", startMs, endMs });
    }
  }

  /** An unlocked track of this kind with room for a clip. Adds one next to its kind if needed. */
  trackFor(role: TrackRole, startMs: number, durationMs: number): Track {
    const { tracks } = this.doc;
    const free = tracks.find((t) => t.role === role && !t.locked && isFree(t, startMs, durationMs));
    if (free) return free;
    const same = tracks.findLastIndex((t) => t.role === role);
    const number = tracks.filter((t) => t.role === role).length + 1;
    const track = Track.parse({
      id: newId("trk"),
      kind: role === "voice" || role === "music" || role === "sfx" ? "audio" : "visual",
      role,
      name: `${NAMES[role]}${number > 1 ? ` ${number}` : ""}`,
      ...(role === "captions" && { captionStyle: {} }),
    });
    this.do({ type: "track.add", track, ...(same >= 0 && { index: same + 1 }) });
    return track;
  }

  /** Cuts every clip that is playing at this moment, except music. */
  splitAt(atMs: number, only?: (clip: Clip) => boolean) {
    for (const track of this.doc.tracks) {
      if (track.locked || track.role === "music") continue;
      const clip = track.clips.find((c) => c.startMs < atMs && clipEnd(c) > atMs);
      if (!clip || (only && !only(clip))) continue;
      try {
        this.do({ type: "clip.split", clipId: clip.id, atMs, newClipId: newId("clip") });
      } catch (error) {
        // A caption cannot be cut inside a word. It stays whole, with the part it starts in.
        if (!(error instanceof OpError) || clip.type !== "caption") throw error;
      }
    }
  }

  /**
   * Plays the timeline's sections in another order. Everything in a section moves with it, so
   * captions and overlays stay with their picture. Music plays on as before.
   */
  rearrange(sections: Range[]) {
    for (const [start, end] of sections) {
      this.splitAt(start);
      this.splitAt(end);
    }
    const shifts: { from: number; to: number; by: number }[] = [];
    let cursor = 0;
    for (const [from, to] of sections) {
      shifts.push({ from, to, by: cursor - from });
      cursor += to - from;
    }
    const by = (ms: number) => shifts.find((s) => ms >= s.from && ms < s.to)?.by ?? 0;
    const moves = this.doc.tracks
      .filter((t) => !t.locked && t.role !== "music")
      .flatMap((t) =>
        t.clips
          .filter((c) => by(c.startMs) !== 0)
          .map((c) => ({ clipId: c.id, trackId: t.id, startMs: c.startMs + by(c.startMs) })),
      );
    if (moves.length) this.do({ type: "clip.move", moves });
    if (this.doc.markers.some((m) => by(m.atMs))) {
      this.do({
        type: "markers.set",
        markers: this.doc.markers.map((m) => ({ ...m, atMs: m.atMs + by(m.atMs) })),
      });
    }
  }

  /** Moves one stretch of time so that it starts where `toMs` is now. */
  moveSection([start, end]: Range, toMs: number) {
    const total = projectDurationMs(this.doc);
    if (toMs >= start && toMs <= end) return;
    const sections: Range[] =
      toMs < start
        ? [
            [0, toMs],
            [start, end],
            [toMs, start],
            [end, total],
          ]
        : [
            [0, start],
            [end, toMs],
            [start, end],
            [toMs, total],
          ];
    this.rearrange(sections.filter(([a, b]) => b > a));
  }
}

const NAMES: Record<TrackRole, string> = {
  main: "Main",
  overlay: "Overlay",
  captions: "Captions",
  voice: "Voice",
  music: "Music",
  sfx: "Effects",
};
