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
import { z } from "zod";
import { AppError } from "../errors.ts";
import { mergeRanges, type Range } from "./speech.ts";

/** Turns an edit that cannot be made into an answer that says what to do differently. */
export function orRefuse<T>(edit: () => T): T {
  try {
    return edit();
  } catch (error) {
    if (error instanceof OpError) throw new AppError(422, error.code, error.message);
    if (error instanceof z.ZodError) {
      const issues = error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`);
      throw new AppError(422, "invalid", `This is not possible. ${issues.join("; ")}`);
    }
    throw error;
  }
}

/** Builds an edit out of several operations, where later ones depend on what earlier ones did. */
export class Draft {
  doc: ProjectDoc;
  readonly ops: Op[] = [];

  constructor(doc: ProjectDoc) {
    this.doc = doc;
  }

  do(...inputs: OpInput[]) {
    const ops = orRefuse(() => inputs.map((input) => OpSchema.parse(input)));
    this.doc = orRefuse(() => applyOps(this.doc, ops));
    this.ops.push(...ops);
  }

  /** Cuts out time from every track. Takes the last range first, so the others stay in place. */
  removeTime(ranges: Range[]) {
    const last = [...ranges].reverse();
    this.do(...last.map(([startMs, endMs]) => ({ type: "range.delete" as const, startMs, endMs })));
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
        if (!(error instanceof AppError) || clip.type !== "caption") throw error;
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

  /** Moves stretches of time, one after the other, to where `toMs` is now. */
  moveSections(ranges: Range[], toMs: number) {
    const moved = mergeRanges(ranges);
    const around = moved.find(([start, end]) => toMs >= start && toMs <= end);
    const to = around ? around[0] : toMs;
    const total = projectDurationMs(this.doc);
    const edges = [0, ...moved.flat(), total];
    const rest: Range[] = [];
    for (let i = 0; i < edges.length; i += 2) rest.push([edges[i]!, edges[i + 1]!]);
    const before = rest.map(([a, b]): Range => [a, Math.min(b, to)]);
    const after = rest.map(([a, b]): Range => [Math.max(a, to), b]);
    this.rearrange([...before, ...moved, ...after].filter(([a, b]) => b > a));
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
