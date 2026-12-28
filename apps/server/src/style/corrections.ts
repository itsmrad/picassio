import { type Clip, clipEnd, type ProjectDoc, type Track } from "@picassio/core";
import { distance } from "./distance.ts";
import type { FieldKey, StyleValues } from "./fields.ts";
import { graded, gradeFor, type PictureLook } from "./grade.ts";
import { captionStyleFor, captionValues } from "./make.ts";
import { median, round } from "./measure/numbers.ts";

/**
 * Learns from what a person changed by hand after a style was applied: reads the settings back from
 * the project, and returns the ones that no longer say what the style says.
 */
export function readCorrections(
  doc: ProjectDoc,
  style: StyleValues,
  looks: Map<string, PictureLook> = new Map(),
): StyleValues {
  const found: StyleValues = { ...fromCaptions(doc, style), ...fromMusic(doc, style) };
  Object.assign(found, fromCuts(doc, style), fromColors(doc, style, looks));
  const changed = Object.entries(found).filter(([key, value]) => {
    const now = { [key]: value } as StyleValues;
    const was = style[key as FieldKey];
    if (was === undefined) return true;
    const [field] = distance(now, { [key]: was } as StyleValues).fields;
    return (field?.distance ?? 0) > 0.02;
  });
  return Object.fromEntries(changed) as StyleValues;
}

const tracksOf = (doc: ProjectDoc, role: Track["role"]) =>
  doc.tracks.filter((t) => t.role === role && t.clips.length > 0);

function fromCaptions(doc: ProjectDoc, style: StyleValues): StyleValues {
  const [track] = tracksOf(doc, "captions");
  if (!track || style["captions.on"] === undefined) return {};
  if (track.hidden) return { "captions.on": false };
  if (!track.captionStyle) return { "captions.on": true };
  const now = captionValues(track.captionStyle, style, doc.canvas);
  // Compared with what the style gives in this project, where a tall picture moves captions up.
  const given = captionValues(captionStyleFor(style, doc.canvas), style, doc.canvas);
  const changed = Object.entries(now).filter(
    ([key, value]) => JSON.stringify(value) !== JSON.stringify(given[key as FieldKey]),
  );
  return { "captions.on": true, ...Object.fromEntries(changed) } as StyleValues;
}

function fromMusic(doc: ProjectDoc, style: StyleValues): StyleValues {
  const [track] = tracksOf(doc, "music");
  if (!track || style["music.on"] === undefined) return {};
  if (track.muted) return { "music.on": false };
  if (style["music.on"] === false) return { "music.on": true };
  const { enabled, amountDb } = doc.audio.ducking;
  return { "music.duckDb": enabled ? -amountDb : 0 };
}

function fromCuts(doc: ProjectDoc, style: StyleValues): StyleValues {
  const lengths = tracksOf(doc, "main").flatMap((t) =>
    t.clips.flatMap((c, i) => {
      const before = t.clips[i - 1];
      return before && "transitionIn" in c && c.transitionIn
        ? [{ ms: c.transitionIn.durationMs, most: mostTransition(before, c) }]
        : [];
    }),
  );
  // Short clips force shorter transitions, which nobody chose.
  const free = lengths.filter((l) => l.ms < l.most);
  if (!free.length || style["cuts.transitionMs"] === undefined) return {};
  return { "cuts.transitionMs": median(free.map((l) => l.ms)) };
}
const mostTransition = (before: Clip, clip: Clip) =>
  Math.floor(Math.min(clipEnd(before) - before.startMs, clip.durationMs) / 2) - 1;

function fromColors(
  doc: ProjectDoc,
  style: StyleValues,
  looks: Map<string, PictureLook>,
): StyleValues {
  if (style["look.kind"] === "animated" || style["color.brightness"] === undefined) return {};
  const shifts = tracksOf(doc, "main").flatMap((t) =>
    t.clips.flatMap((clip) => {
      const look = "assetId" in clip && looks.get(clip.assetId);
      if (!look || !("color" in clip)) return [];
      const [now, given] = [graded(look, clip.color), graded(look, gradeFor(look, style))];
      return [
        {
          brightness: now.brightness - given.brightness,
          contrast: now.contrast - given.contrast,
          saturation: now.saturation - given.saturation,
          warmth: now.warmth - given.warmth,
        },
      ];
    }),
  );
  const result: StyleValues = {};
  for (const key of ["brightness", "contrast", "saturation", "warmth"] as const) {
    const was = style[`color.${key}`];
    const shift = median(shifts.map((s) => s[key]));
    if (was === undefined || Math.abs(shift) < 0.015) continue;
    result[`color.${key}`] = round(Math.min(1, Math.max(key === "warmth" ? -1 : 0, was + shift)));
  }
  return result;
}
