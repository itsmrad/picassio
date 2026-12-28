import type { ProjectDoc } from "./schema.ts";

/** A part of a published video. Its time is in whole seconds, which is how chapters are written. */
export interface Chapter {
  atMs: number;
  title: string;
}

/** What video sites ask for. With fewer or shorter chapters, they show none. */
const FEWEST_CHAPTERS = 3;
const SHORTEST_CHAPTER_MS = 10_000;

/**
 * Chapters that a video site accepts: in order, the first at 0:00, and each long enough. One that
 * comes too soon after another, or too close to the end, is left out. Empty when too few are left.
 */
export function chaptersFrom(marks: Chapter[], lengthMs: number): Chapter[] {
  const { chapters } = fit(marks, lengthMs);
  return chapters.length >= FEWEST_CHAPTERS ? chapters : [];
}

function fit(marks: Chapter[], lengthMs: number) {
  const chapters: Chapter[] = [];
  let leftOut = marks.length;
  const add = (atMs: number, title: string) => {
    const before = chapters.at(-1);
    const early = before && atMs - before.atMs < SHORTEST_CHAPTER_MS;
    if (early || lengthMs - atMs < SHORTEST_CHAPTER_MS) return;
    chapters.push({ atMs, title });
    leftOut--;
  };
  for (const mark of marks.toSorted((a, b) => a.atMs - b.atMs)) {
    const atMs = Math.floor(mark.atMs / 1000) * 1000;
    const title = mark.title.replace(/\s+/g, " ").trim();
    if (!title) continue;
    if (chapters.length) add(atMs, title);
    else if (atMs < SHORTEST_CHAPTER_MS) add(0, title);
    else {
      chapters.push({ atMs: 0, title: "Start" });
      add(atMs, title);
    }
  }
  return { chapters, leftOut };
}

const marksOf = (doc: ProjectDoc): Chapter[] =>
  doc.markers.map(({ atMs, name }) => ({ atMs, title: name }));

export const markerChapters = (doc: ProjectDoc, lengthMs: number): Chapter[] =>
  chaptersFrom(marksOf(doc), lengthMs);

/** How many markers have no name, or leave a chapter too short. */
export const markersLeftOut = (doc: ProjectDoc, lengthMs: number): number =>
  fit(marksOf(doc), lengthMs).leftOut;
