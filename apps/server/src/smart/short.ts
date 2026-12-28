import {
  clipEnd,
  findCleanUp,
  isTall,
  mergeRanges,
  newId,
  type Op,
  type ProjectDoc,
  type Range,
  SAFE,
  type SpokenWord,
  TextClip,
} from "@picassio/core";
import { animated } from "@picassio/render";
import { Draft } from "../agent/draft.ts";
import type { Look } from "./look.ts";

/** What makes a cut-out moment a short that can be posted: no dead air, and a line that says what it is. */

/** Longer pauses than this are cut down to `LEAVE_MS`. A breath stays, or it sounds rushed. */
const PAUSE_MS = 650;
const LEAVE_MS = 260;

/** Takes out what is `gone` already, long pauses, "um", and words said twice by accident. */
export function tighten(doc: ProjectDoc, words: SpokenWord[], gone: Range[] = []): Op[] {
  const staying = words.filter(
    (w) => !gone.some(([from, to]) => from <= w.startMs && w.endMs <= to),
  );
  const cuts = findCleanUp(doc, staying, {
    pausesOverMs: PAUSE_MS,
    leaveMs: LEAVE_MS,
    fillers: true,
    repeats: true,
  });
  const draft = new Draft(doc);
  draft.removeTime(
    mergeRanges([...gone, ...cuts.map(({ startMs, endMs }): Range => [startMs, endMs])]),
  );
  return draft.ops;
}

const TITLE_MS = 4000;
const TITLE_SIZE = 0.034;
const LINE = 1.2;
const LETTERS_PER_LINE = 22;

/** The title over the first seconds, where it hides no face. */
export function titleOps(doc: ProjectDoc, title: string, look: Look): Op[] {
  const main = doc.tracks.find((t) => t.role === "main")!.clips;
  const durationMs = Math.min(TITLE_MS, clipEnd(main.at(-1)!));
  const size = isTall(doc.canvas) ? TITLE_SIZE : TITLE_SIZE * 1.6;
  const lines = Math.min(3, Math.ceil(title.length / LETTERS_PER_LINE));
  const height = size * (LINE * lines + 0.8);
  const draft = new Draft(doc);
  const track = draft.trackFor("overlay", 0, durationMs);
  const clip = TextClip.parse({
    type: "text",
    id: newId("clip"),
    name: "Title",
    startMs: 0,
    durationMs,
    text: title,
    transform: { x: 0.5, y: quietPlace(headsIn(doc, look, durationMs), height) },
    style: {
      size,
      weight: 800,
      color: "#111111",
      lineHeight: LINE,
      maxWidth: SAFE.right - SAFE.left - 0.1,
      background: { color: "#ffffff", padding: 0.4, radius: 0.3 },
    },
    animateIn: "pop",
    animateOut: "fade",
  });
  draft.do({ type: "clip.add", trackId: track.id, clip });
  return draft.ops;
}

/** From hair to chin, as fractions of the frame's height. */
type Head = Range;

/** The heads that are seen in the first part of the video, at every moment that was looked at. */
export function headsIn(doc: ProjectDoc, look: Look, untilMs: number): Head[] {
  const main = doc.tracks.find((t) => t.role === "main")!;
  const frame = doc.canvas.width / doc.canvas.height;
  return main.clips.flatMap((clip): Head[] => {
    const asset = clip.type === "video" ? doc.assets[clip.assetId] : undefined;
    if (clip.type !== "video" || clip.startMs >= untilMs || !asset?.width || !asset.height) {
      return [];
    }
    const { transform, inMs, speed, startMs, offsetMs } = clip;
    // The picture as fractions of the frame, before it is scaled.
    const shape = asset.width / asset.height / frame;
    const covers = transform.fit === "cover" ? Math.max(1, shape) : Math.min(1, shape);
    const until = Math.min(untilMs, clipEnd(clip));
    return look.sights.flatMap(({ atMs, faces }) => {
      const at = startMs + (atMs - inMs) / speed;
      if (at < startMs || at >= until) return [];
      const now = (prop: "x" | "y" | "scale") => animated(transform, prop, offsetMs + at - startMs);
      const wide = covers * now("scale");
      const high = wide / shape;
      return faces
        .filter((f) => Math.abs(now("x") - 0.5 + (f.x - 0.5) * wide) < 0.5)
        .map((f): Head => {
          const middle = now("y") + (f.y - 0.5) * high;
          // A found face reaches from the eyebrows to the chin.
          return [middle - 0.75 * f.h * high, middle + 0.55 * f.h * high];
        });
    });
  });
}

/** The middle of the band that hides the fewest heads: at the top if it can be, else under the chin. */
export function quietPlace(heads: Head[], height: number): number {
  const places = [SAFE.top + height / 2];
  // Captions stand at the bottom of the free part, so the title ends above them.
  for (let y = 0.5 - height / 2; y > SAFE.top + height; y -= 0.02) places.push(y);
  const hidden = (y: number) =>
    heads.filter(([from, to]) => from < y + height / 2 && to > y - height / 2).length;
  return places.reduce((best, y) => (hidden(y) < hidden(best) ? y : best));
}
