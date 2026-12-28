import { isSourced, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { shownClips } from "./faults.ts";

/** This much of a film with new pictures in it is a new film. */
const NEW_SHARE = 0.3;
/** A small edit takes one or two tools. Making a reel of a recording takes at least this many. */
const TOOLS = 4;
/** Shorter than this, there is no film yet. */
const LEAST_MS = 3000;

/**
 * Whether an answer made a film, or so much of one that somebody has to look at it before it is called
 * ready. "Cut the first 3 seconds" is not that, and stays fast. `tools` are the names of those that edited.
 */
export function isMuchChanged(before: ProjectDoc, now: ProjectDoc, tools: string[]): boolean {
  const length = projectDurationMs(now);
  if (length < LEAST_MS || JSON.stringify(before.tracks) === JSON.stringify(now.tracks))
    return false;
  if (new Set(tools).size >= TOOLS) return true;
  const old = shownClips(before);
  const [ids, files] = [
    new Set(old.map((c) => c.id)),
    new Set(old.flatMap((c) => ("assetId" in c ? [c.assetId] : []))),
  ];
  const isNew = (clip: (typeof old)[number]) =>
    !ids.has(clip.id) && !(isSourced(clip) && files.has(clip.assetId));
  const added = shownClips(now).filter(isNew);
  // One file put on an empty timeline is a file, and not a film yet.
  if (!old.length && added.length < 2) return false;
  return added.reduce((sum, clip) => sum + clip.durationMs, 0) >= length * NEW_SHARE;
}
