import type { Asset } from "../assets/service.ts";

/** Raise this when the results of `lookAt` change, so that stored ones are made again. */
const VERSION = 4;
/** What was seen in a video is stored in parts of this length. */
export const PART_MS = 60_000;

/** Edits that make a copy of a file. `generation.how` of the copy starts with this. */
export const COPIES = { cleanVoice: "clean-voice-", cutOut: "cut-out-" } as const;
export type CopyEdit = keyof typeof COPIES;

/** Part of a video, in milliseconds of the file. */
export interface Stretch {
  startMs: number;
  endMs: number;
}
type Made = Partial<Pick<Asset, "source" | "generation">>;
type Seen = Pick<Asset, "id" | "durationMs"> & Made;

/** Which file an asset is a copy of, and which edit made it. */
export function copyOf({ source, generation }: Made): { assetId: string; edit: CopyEdit } | null {
  if (source !== "edited" || !generation?.from) return null;
  const how = String(generation.how);
  const edit = (Object.keys(COPIES) as CopyEdit[]).find((name) => how.startsWith(COPIES[name]));
  return edit ? { assetId: generation.from as string, edit } : null;
}

/** A copy with a cleaned voice has the same picture as this file, so both share what was seen. */
export const samePictureAs = (asset: Made) => {
  const copy = copyOf(asset);
  return copy?.edit === "cleanVoice" ? copy.assetId : null;
};
export const lookKey = (asset: Seen, part: number, version = VERSION) =>
  `assets/${samePictureAs(asset) ?? asset.id}/look${version}-${part}`;

/** Everything that may be stored about a video, to remove with it. */
export const lookKeys = (asset: Seen) => {
  // What was seen in such a copy belongs to the original.
  if (samePictureAs(asset)) return [];
  // Pictures have no length and one part.
  const parts = Math.ceil((asset.durationMs || 1) / PART_MS);
  // Also what older versions of the server stored.
  return Array.from({ length: parts * VERSION }, (_, n) =>
    lookKey(asset, n % parts, VERSION - Math.floor(n / parts)),
  );
};

/** The part of the original that a copy has. Nothing if it has all of it. */
export function stretchOf({ generation }: Made): Stretch | null {
  const { startMs, endMs } = (generation ?? {}) as Partial<Stretch>;
  return startMs === undefined || endMs === undefined ? null : { startMs, endMs };
}

export type Transcript = NonNullable<Asset["transcript"]>;

/** What is said in a copy, at the times of the copy. */
export function wordsIn(copy: Made, transcript: Transcript): Transcript {
  const { startMs, endMs } = stretchOf(copy) ?? { startMs: 0, endMs: Number.POSITIVE_INFINITY };
  const words = transcript.words
    .filter((word) => word.endMs > startMs && word.startMs < endMs)
    .map((word) => ({
      ...word,
      startMs: Math.max(0, Math.round(word.startMs - startMs)),
      endMs: Math.round(Math.min(word.endMs, endMs) - startMs),
    }));
  return { ...transcript, words };
}
