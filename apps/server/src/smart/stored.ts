import type { Asset } from "../assets/service.ts";

/** Raise this when the results of `lookAt` change, so that stored ones are made again. */
const VERSION = 4;
/** What was seen in a video is stored in parts of this length. */
export const PART_MS = 60_000;

type Seen = Pick<Asset, "id" | "durationMs"> & Partial<Pick<Asset, "source" | "generation">>;
/** A copy with a cleaned voice has the same picture, so both share what was seen. */
export const lookKey = ({ id, source, generation }: Seen, part: number, version = VERSION) =>
  `assets/${(source === "edited" && generation?.from) || id}/look${version}-${part}`;

/** Everything that may be stored about a video, to remove with it. */
export const lookKeys = (asset: Seen) => {
  // What was seen in a copy belongs to the original.
  if (asset.source === "edited") return [];
  // Pictures have no length and one part.
  const parts = Math.ceil((asset.durationMs || 1) / PART_MS);
  // Also what older versions of the server stored.
  return Array.from({ length: parts * VERSION }, (_, n) =>
    lookKey(asset, n % parts, VERSION - Math.floor(n / parts)),
  );
};
