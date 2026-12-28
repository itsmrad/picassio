import type { ProjectDoc } from "./schema.ts";

/** A part of a published video. Its time is in whole seconds, which is how chapters are written. */
export interface Chapter {
  atMs: number;
  title: string;
}

/** What video sites ask for. With fewer or shorter chapters, they show none. */
export const FEWEST_CHAPTERS = 3;
export const SHORTEST_CHAPTER_MS = 10_000;

/**
 * Chapters that a video site accepts: in order, the first at 0:00, and each long enough. One that
 * comes too soon after another, or too close to the end, is left out. Empty when too few are left.
 */
export function chaptersFrom(marks: Chapter[], lengthMs: number): Chapter[] {
  const chapters: Chapter[] = [];
  const add = (atMs: number, title: string) => {
    const before = chapters.at(-1);
    const fits = !before || atMs - before.atMs >= SHORTEST_CHAPTER_MS;
    if (fits && lengthMs - atMs >= SHORTEST_CHAPTER_MS) chapters.push({ atMs, title });
  };
  for (const mark of marks.toSorted((a, b) => a.atMs - b.atMs)) {
    const atMs = Math.floor(mark.atMs / 1000) * 1000;
    const title = mark.title.replace(/\s+/g, " ").trim();
    if (!title) continue;
    if (chapters.length) add(atMs, title);
    else if (atMs < SHORTEST_CHAPTER_MS) add(0, title);
    else {
      add(0, "Start");
      add(atMs, title);
    }
  }
  return chapters.length >= FEWEST_CHAPTERS ? chapters : [];
}

export const markerChapters = (doc: ProjectDoc, lengthMs: number): Chapter[] =>
  chaptersFrom(
    doc.markers.map(({ atMs, name }) => ({ atMs, title: name })),
    lengthMs,
  );
