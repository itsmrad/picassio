import { type Clip, clipEnd, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { imagesIn, readGraphic } from "@picassio/graphics";
import { inventedFigures, textsOf } from "../../studio/facts.ts";
import { sec } from "../time.ts";
import { type Fault, type Named, shownClips } from "./faults.ts";
import { isOver, OPENING_MS } from "./moments.ts";

/** Whether the pictures of a film show what it says, and whether what it says is known. */

/** Graphics that are words in a nice arrangement, unless a photo is in them. All others draw a thing. */
const WORDS = new Set(
  "hook title chapter number quote end list lowerThird sentence process causes timeline rank compare code post chat share".split(
    " ",
  ),
);
/** An end card may be words. More than this of a film is a slide show. */
const MOST_WORDS = 0.4;

function isWords(clip: Clip) {
  if (clip.type === "text" || clip.type === "caption") return true;
  if (clip.type !== "graphic") return false;
  const spec = readGraphic(clip.graphic);
  return !spec || (WORDS.has(spec.template) && !imagesIn(spec).length);
}

/** True where a viewer has something to read, and nothing to look at. */
export function isOnlyWords(doc: ProjectDoc, atMs: number): boolean {
  const there = shownClips(doc).filter((clip) => isOver(clip, atMs));
  return there.length > 0 && there.every(isWords);
}

export function wordsFaults(doc: ProjectDoc): Fault[] {
  const length = projectDurationMs(doc);
  const clips = shownClips(doc);
  const edges = [...new Set(clips.flatMap((c) => [c.startMs, clipEnd(c)]))].sort((a, b) => a - b);
  const parts = edges
    .slice(1)
    .map((to, i) => ({ from: edges[i]!, ms: to - edges[i]! }))
    .filter(({ from }) => isOnlyWords(doc, from));
  const words = parts.reduce((sum, { ms }) => sum + ms, 0);
  if (!length || words <= length * MOST_WORDS) return [];
  return [
    {
      atMs: parts[0]!.from,
      what: `For ${sec(words)} of ${sec(length)}s there is only text to read, and nothing to look at.`,
      fix: "Show the things that are talked about, behind the words or instead of them, all in one go: real pictures with find_pictures if you have it, the user's own, or drawn ones with graphic. Keep at most the end as text.",
      isSure: true,
    },
  ];
}

/** Of a drawing, only its words: its numbers say where things are, and state nothing. */
function readable(content: Record<string, unknown> = {}): Record<string, unknown> {
  const { scene, steps } = content as { scene?: unknown; steps?: { say?: string }[] };
  if (typeof scene !== "string" || !Array.isArray(steps)) return content;
  const labels = [...scene.matchAll(/<text\b[^>]*>([^<]+)/g)].map(([, label]) => label!.trim());
  return { words: [...steps.flatMap(({ say }) => say ?? []), ...labels] };
}

/** What the viewer reads in a clip. */
export function wordsOn(clip: Clip): string {
  if (clip.type === "text") return clip.text;
  if (clip.type !== "graphic") return "";
  const content = readable(clip.graphic.content as Record<string, unknown>);
  const { prefix = "", value, suffix = "" } = content;
  const figure = typeof value === "number" ? [`${prefix}${value}${suffix}`] : [];
  const rest = textsOf(content).filter(({ field }) => !/^(prefix|suffix)$/.test(field));
  return [...figure, ...rest.map(({ text }) => text)].join(" / ");
}

/**
 * Figures that neither the user, nor a recording, nor an opened article gives. `known` is all of that as
 * text, and `voice` what a made voice says.
 */
export function unknownFigures(
  doc: ProjectDoc,
  voice: { text: string; atMs: number }[],
  known: string,
  named: Named,
): Fault[] {
  const shown = shownClips(doc).flatMap((clip) => {
    const isGraphic = clip.type === "graphic";
    if (!isGraphic && clip.type !== "text") return [];
    const { template, content } = isGraphic
      ? {
          template: String(clip.graphic.template),
          content: readable(clip.graphic.content as Record<string, unknown>),
        }
      : { template: "text", content: { text: clip.text } };
    return [
      { atMs: clip.startMs, who: named(clip), wrong: inventedFigures(template, content, known) },
    ];
  });
  const said = voice.map(({ text, atMs }) => ({
    ...{ atMs, who: "the voice" },
    wrong: inventedFigures("text", { text }, known),
  }));
  return [...shown, ...said]
    .filter(({ wrong }) => wrong.length)
    .map(({ atMs, who, wrong }) => ({
      atMs,
      what: `Nobody gave ${wrong.slice(0, 3).join(", ")} in ${who}, and no opened article says it.`,
      fix: "Take the figure that look_up answers with, or say it without a figure.",
      isSure: true,
    }));
}

/** What the assistant answers about one picture that it saw. */
export interface Verdict {
  shows: string;
  fits: boolean;
  only_here: boolean;
  source: string;
}
export interface Judged {
  atMs: number;
  onlyWords: boolean;
  verdict: Verdict;
}

/** This share of the pictures may say little, such as an end card. None of the opening may. */
const MOST_WEAK = 1 / 3;

/** `sources` is how many articles were opened for this answer. */
export function judgedFaults(judged: Judged[], sources: number): Fault[] {
  const weak = judged.filter(({ onlyWords, verdict: v }) => onlyWords || !v.fits || !v.only_here);
  const isWeakFilm = weak.length > judged.length * MOST_WEAK;
  const opens = (atMs: number) => atMs <= OPENING_MS.at(-1)!;
  const known = (source: string) => {
    const [, n] = /^S(\d+)$/i.exec(source) ?? [];
    return n ? Number(n) >= 1 && Number(n) <= sources : /^(user|no fact)$/i.test(source);
  };
  return [
    ...weak.map(({ atMs, onlyWords, verdict: { shows, fits } }) => ({
      atMs,
      what: onlyWords
        ? `The picture at ${sec(atMs)}s is only words.`
        : fits
          ? `The picture at ${sec(atMs)}s (${shows}) could be in a film about anything.`
          : `The picture at ${sec(atMs)}s (${shows}) does not show what is said there.`,
      fix: "Show the thing itself: a real picture with find_pictures if you have it, or a drawn one with graphic. If it cannot be shown, say something else there that can.",
      // A picture of something else is wrong anywhere. One that says little may be meant.
      isSure: isWeakFilm || opens(atMs) || !fits,
    })),
    ...judged
      .filter(({ verdict }) => !known(verdict.source))
      .map(({ atMs }) => ({
        atMs,
        what: `What is stated at ${sec(atMs)}s has no source.`,
        fix: "Look it up with look_up and say what the article says, or say less.",
        isSure: true,
      })),
  ];
}
